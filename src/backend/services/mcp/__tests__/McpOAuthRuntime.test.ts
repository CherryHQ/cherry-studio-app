import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { HttpError } from '@/backend/services/http';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';
import type { RemoteMcpServer } from '@/shared/data/types/mcpServer';

import { McpOAuthRuntime } from '../McpOAuthRuntime';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { scheme: 'cherrystudio-dev' } },
}));
const mockExpoFetch = jest.fn();
jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockExpoFetch(...args) }));
const mockRequest = jest.fn();
jest.mock('@/backend/services/http/createHttpClient', () => ({
  createHttpClient: jest.fn(() => ({ request: mockRequest })),
}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  getRandomBytes: () => new Uint8Array(32).fill(7),
  digestStringAsync: async () => 'Y2hhbGxlbmdl',
  randomUUID: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const endpointUrl = 'https://mcp.example/mcp';
const issuer = 'https://auth.example';
const metadataPath = '/.well-known/oauth-authorization-server';
const resourcePath = '/.well-known/oauth-protected-resource/mcp';
const token = { access_token: 'test-access', refresh_token: 'test-refresh', token_type: 'Bearer' };
const authMetadata = {
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  registration_endpoint: `${issuer}/register`,
  response_types_supported: ['code'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
  authorization_response_iss_parameter_supported: true,
};
const registration = { client_id: 'registered-client', client_secret: 'stored-secret' };
const storage = new Map<string, string>();

function json(data: unknown, status = 200) {
  return { data: JSON.stringify(data), headers: { 'content-type': 'application/json' }, status };
}

function challenge(metadataUrl?: string, scope?: string) {
  return new Response(null, {
    status: 401,
    headers: {
      'www-authenticate': [
        'Bearer realm="mcp"',
        metadataUrl && `resource_metadata="${metadataUrl}"`,
        scope && `scope="${scope}"`,
      ]
        .filter(Boolean)
        .join(', '),
    },
  });
}

function callbackFor(
  attempt: Awaited<ReturnType<McpOAuthRuntime['begin']>>,
  callbackIssuer = issuer,
) {
  const callback = new URL(attempt.redirectUrl);
  callback.searchParams.set('state', new URL(attempt.authorizationUrl).searchParams.get('state')!);
  callback.searchParams.set('code', 'test-code');
  callback.searchParams.set('iss', callbackIssuer);
  return callback;
}

function callsTo(path: string) {
  return mockRequest.mock.calls
    .map(([request]) => request)
    .filter((request) => request.path === path);
}

async function begin(runtime: McpOAuthRuntime) {
  const attempt = await runtime.begin({ name: 'Server', endpointUrl, clientId: 'public-client' });
  return { attempt, callback: callbackFor(attempt) };
}

beforeEach(() => {
  setActiveProfile(LOCAL_PROFILE);
  jest.clearAllMocks();
  mockRequest.mockReset();
  mockExpoFetch.mockReset();
  jest.mocked(randomUUID).mockReturnValue('00000000-0000-4000-8000-000000000001');
  mockExpoFetch.mockImplementation(async () => challenge());
  storage.clear();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => storage.get(key) ?? null);
  jest
    .mocked(SecureStore.setItemAsync)
    .mockImplementation(async (key, value) => void storage.set(key, value));
  jest
    .mocked(SecureStore.deleteItemAsync)
    .mockImplementation(async (key) => void storage.delete(key));
  mockRequest.mockImplementation(async ({ path }: { path: string }) => {
    if (path === resourcePath)
      return json({ resource: endpointUrl, authorization_servers: [issuer] });
    if (path === metadataPath) return json(authMetadata);
    if (path === '/token') return json(token);
    throw new Error(`Unexpected OAuth request ${path}`);
  });
});
afterEach(() => setActiveProfile(LOCAL_PROFILE));

it.each(['{', 'null', '[]'])(
  'requires reauthorization for an invalid saved grant (%s)',
  async (raw) => {
    const runtime = new McpOAuthRuntime();
    const { attempt, callback } = await begin(runtime);
    const grant = await runtime.complete(attempt.attemptId, callback.href);
    const key = `mcp-oauth.${grant.authorizationId}`;
    storage.set(key, raw);
    mockRequest.mockClear();

    await expect(
      runtime.token({ endpointUrl, oauth: grant }, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'reauthorize' });
    expect(mockRequest).not.toHaveBeenCalled();
    expect(storage.get(key)).toBe(raw);
  },
);

it('isolates grants by profile while keeping previously published local keys reachable', async () => {
  const local = new McpOAuthRuntime();
  const { attempt, callback } = await begin(local);
  const grant = await local.complete(attempt.attemptId, callback.href);
  const config = { endpointUrl, oauth: grant };
  expect(storage.has(`mcp-oauth.${grant.authorizationId}`)).toBe(true);
  await local.stop();

  const enterpriseProfile = {
    id: 'enterprise',
    address: 'https://enterprise.example',
    identity: { authentication: 'password' as const, deployment: 'server', subject: 'user' },
  };
  setActiveProfile(enterpriseProfile);
  const enterprise = new McpOAuthRuntime();
  await expect(enterprise.token(config, new AbortController().signal)).rejects.toMatchObject({
    code: 'reauthorize',
  });
  const next = await begin(enterprise);
  mockRequest.mockResolvedValueOnce(json({ ...token, access_token: 'enterprise' }));
  await enterprise.complete(next.attempt.attemptId, next.callback.href);
  await expect(enterprise.token(config, new AbortController().signal)).resolves.toBe('enterprise');
  await enterprise.stop();

  setActiveProfile(LOCAL_PROFILE);
  const reopenedLocal = new McpOAuthRuntime();
  await expect(reopenedLocal.token(config, new AbortController().signal)).resolves.toBe(
    'test-access',
  );
  await reopenedLocal.remove(grant.authorizationId);
  await reopenedLocal.stop();

  setActiveProfile(enterpriseProfile);
  const reopenedEnterprise = new McpOAuthRuntime();
  await expect(reopenedEnterprise.token(config, new AbortController().signal)).resolves.toBe(
    'enterprise',
  );
  await reopenedEnterprise.stop();
});

it.each([
  ['server-confirmed', 'client_secret_post', 'new'],
  ['requested fallback for a legacy prefilled ID', undefined, 'legacy-row'],
  ['SDK fallback for a grant that predates method storage', undefined, 'legacy-grant'],
] as const)(
  'uses %s auth method for exchange, refresh and re-authorization',
  async (_label, method, priorRecord) => {
    mockRequest
      .mockResolvedValueOnce(json({ resource: endpointUrl, authorization_servers: [issuer] }))
      .mockResolvedValueOnce(json(authMetadata))
      .mockResolvedValueOnce(
        json(
          {
            ...registration,
            token_endpoint_auth_method: method,
            redirect_uris: ['cherrystudio-dev://plugins/mcp/oauth-callback'],
          },
          201,
        ),
      )
      .mockResolvedValueOnce(json({ ...token, expires_in: 0 }));
    const runtime = new McpOAuthRuntime();
    const input = { name: 'Server', endpointUrl };
    const initial = await runtime.begin(input);
    expect(JSON.parse(callsTo('/register')[0].body)).toMatchObject({
      token_endpoint_auth_method: 'client_secret_post',
    });
    expect(new URL(initial.authorizationUrl).searchParams.get('client_id')).toBe(
      registration.client_id,
    );
    const grant = await runtime.complete(initial.attemptId, callbackFor(initial).href);
    const initialRequest = callsTo('/token')[0];
    expect(new Headers(initialRequest.headers).has('authorization')).toBe(false);
    expect(new URLSearchParams(initialRequest.body).get('client_secret')).toBe(
      registration.client_secret,
    );
    expect(grant.clientId).toBeUndefined();
    expect(JSON.stringify(grant)).not.toContain(registration.client_secret);
    expect(JSON.parse([...storage.values()][0]!)).toMatchObject({
      client: { ...registration, token_endpoint_auth_method: 'client_secret_post' },
    });
    await runtime.stop();

    if (priorRecord === 'legacy-grant') {
      const [key, value] = [...storage.entries()][0]!;
      const legacyGrant = JSON.parse(value);
      delete legacyGrant.client.token_endpoint_auth_method;
      storage.set(key, JSON.stringify(legacyGrant));
    }

    const reopened = new McpOAuthRuntime();
    const oauth = {
      authorizationId: grant.authorizationId,
      clientId: priorRecord === 'new' ? undefined : registration.client_id,
    };
    const previous: RemoteMcpServer = {
      ...input,
      id: 'server-1',
      oauth,
      isEnabled: true,
      disabledTools: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    await expect(
      reopened.token({ endpointUrl, oauth }, new AbortController().signal),
    ).resolves.toBe('test-access');
    const again = await reopened.begin({ ...input, clientId: oauth.clientId }, previous);
    jest.mocked(randomUUID).mockReturnValue('00000000-0000-4000-8000-000000000002');
    expect(new URL(again.authorizationUrl).searchParams.get('client_id')).toBe(
      registration.client_id,
    );
    await expect(
      reopened.complete(again.attemptId, callbackFor(again).href),
    ).resolves.toMatchObject({ clientId: undefined });
    expect(callsTo('/register')).toHaveLength(1);
    const requests = callsTo('/token');
    expect(requests.map(({ body }) => new URLSearchParams(body).get('grant_type'))).toEqual([
      'authorization_code',
      'refresh_token',
      'authorization_code',
    ]);
    for (const [index, { headers, body, method }] of requests.entries()) {
      expect(method).toBe('POST');
      const form = new URLSearchParams(body);
      const authorization = new Headers(headers).get('authorization');
      if (index > 0 && priorRecord === 'legacy-grant') {
        expect(authorization).toBe(
          `Basic ${btoa(`${registration.client_id}:${registration.client_secret}`)}`,
        );
        expect(form.has('client_secret')).toBe(false);
      } else {
        expect(authorization).toBeNull();
        expect(form.get('client_id')).toBe(registration.client_id);
        expect(form.get('client_secret')).toBe(registration.client_secret);
      }
      expect(form.get('resource')).toBe(endpointUrl);
    }

    const manual = await reopened.begin({ ...input, clientId: 'replacement-public-id' }, previous);
    await reopened.complete(manual.attemptId, callbackFor(manual).href);
    const manualRequest = callsTo('/token').at(-1);
    expect(new URLSearchParams(manualRequest.body).get('client_id')).toBe('replacement-public-id');
    expect(new URLSearchParams(manualRequest.body).has('client_secret')).toBe(false);
    expect(new Headers(manualRequest.headers).has('authorization')).toBe(false);
    await reopened.stop();
  },
);

it('honors the server-confirmed method when it overrides the requested method', async () => {
  mockRequest
    .mockResolvedValueOnce(json({ resource: endpointUrl, authorization_servers: [issuer] }))
    .mockResolvedValueOnce(json(authMetadata))
    .mockResolvedValueOnce(
      json(
        {
          ...registration,
          token_endpoint_auth_method: 'client_secret_basic',
          redirect_uris: ['cherrystudio-dev://plugins/mcp/oauth-callback'],
        },
        201,
      ),
    );
  const runtime = new McpOAuthRuntime();
  const attempt = await runtime.begin({ name: 'Server', endpointUrl });
  await runtime.complete(attempt.attemptId, callbackFor(attempt).href);
  expect(JSON.parse(callsTo('/register')[0].body)).toMatchObject({
    token_endpoint_auth_method: 'client_secret_post',
  });
  const { headers, body } = callsTo('/token')[0];
  expect(new Headers(headers).get('authorization')).toBe(
    `Basic ${btoa(`${registration.client_id}:${registration.client_secret}`)}`,
  );
  expect(new URLSearchParams(body).has('client_secret')).toBe(false);
  expect(JSON.parse([...storage.values()][0]!)).toMatchObject({
    client: { ...registration, token_endpoint_auth_method: 'client_secret_basic' },
  });
  await runtime.stop();
});

it.each([
  ['advertised 404', 404, '{}', true],
  ['advertised HTTP failure', 500, '{}', true],
  ['advertised invalid JSON', 200, 'not JSON', true],
  ['well-known transient failure', 502, '{}', false],
  ['well-known invalid metadata', 200, '{}', false],
])('stops discovery at the resource boundary on %s', async (_label, status, data, advertised) => {
  if (advertised)
    mockExpoFetch.mockResolvedValueOnce(challenge('https://mcp.example/resource-metadata'));
  mockRequest.mockResolvedValueOnce({ ...json(null), data, status });
  const runtime = new McpOAuthRuntime();
  await expect(begin(runtime)).rejects.toMatchObject({
    stage: 'discovery',
    code: status === 200 ? 'invalid_response' : 'network',
    statusCode: status === 200 ? undefined : status,
  });
  expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
    advertised ? '/resource-metadata' : resourcePath,
  ]);
  await runtime.stop();
});

it('uses the POST-only challenge and sends its scope and verbatim resource', async () => {
  const resource = 'https://mcp.example';
  mockExpoFetch
    .mockResolvedValueOnce(new Response(null, { status: 405 }))
    .mockResolvedValueOnce(challenge('https://mcp.example/resource-metadata', 'tools:read'));
  mockRequest.mockResolvedValueOnce(
    json({ resource, authorization_servers: [issuer], scopes_supported: ['tools:write'] }),
  );
  const runtime = new McpOAuthRuntime();
  const { attempt, callback } = await begin(runtime);
  expect(mockExpoFetch.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'POST']);
  const probe = mockExpoFetch.mock.calls[1]![1];
  expect(probe.headers).toMatchObject({
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
  });
  expect(JSON.parse(probe.body)).toMatchObject({ jsonrpc: '2.0', method: 'initialize' });
  expect(callsTo('/resource-metadata')).toHaveLength(1);
  const url = new URL(attempt.authorizationUrl);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('scope')).toBe('tools:read');
  expect(url.searchParams.get('resource')).toBe(resource);
  await runtime.complete(attempt.attemptId, callback.href);
  expect(new URLSearchParams(callsTo('/token')[0].body).get('resource')).toBe(resource);
  await runtime.stop();
});

it('uses the configured MCP resource when both legacy metadata locations return 404', async () => {
  const legacyIssuer = new URL(endpointUrl).origin;
  mockRequest
    .mockResolvedValueOnce(json(null, 404))
    .mockResolvedValueOnce(json(null, 404))
    .mockResolvedValueOnce(json({ ...authMetadata, issuer: legacyIssuer }));
  const runtime = new McpOAuthRuntime();
  const { attempt } = await begin(runtime);
  expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
    resourcePath,
    '/.well-known/oauth-protected-resource',
    metadataPath,
  ]);
  expect(new URL(attempt.authorizationUrl).searchParams.get('resource')).toBe(endpointUrl);
  await runtime.complete(attempt.attemptId, callbackFor(attempt, legacyIssuer).href);
  expect(new URLSearchParams(callsTo('/token')[0].body).get('resource')).toBe(endpointUrl);
  await runtime.stop();
});

it.each([
  [429, 'invalid_redirect_uri', 'network', undefined],
  [503, 'invalid_redirect_uri', 'network', undefined],
  [400, 'invalid_redirect_uri', 'configuration', 'redirect_uri_rejected'],
  [400, 'private_error_code_123', 'configuration', undefined],
  [404, undefined, 'configuration', 'registration_unsupported'],
  [405, undefined, 'configuration', 'registration_unsupported'],
  [501, undefined, 'configuration', 'registration_unsupported'],
])('projects DCR HTTP %s through the real SDK', async (status, error, code, reason) => {
  mockRequest
    .mockResolvedValueOnce(json({ resource: endpointUrl, authorization_servers: [issuer] }))
    .mockResolvedValueOnce(json(authMetadata))
    .mockResolvedValueOnce(json({ error, error_description: 'private response text' }, status));
  const runtime = new McpOAuthRuntime();
  const failure = await runtime
    .begin({ name: 'Server', endpointUrl })
    .catch((error: unknown) => error);
  expect(failure).toMatchObject({ code, stage: 'registration', reason, statusCode: status });
  expect(JSON.stringify(failure)).not.toContain('private');
  await runtime.stop();
});

it('preserves validation and size limits at discovery', async () => {
  const runtime = new McpOAuthRuntime();
  mockRequest.mockRejectedValueOnce(
    new HttpError('Oversized response.', { kind: 'invalid_response' }),
  );
  await expect(begin(runtime)).rejects.toMatchObject({
    code: 'invalid_response',
    stage: 'discovery',
  });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  mockRequest
    .mockResolvedValueOnce(json({ resource: endpointUrl, authorization_servers: [issuer] }))
    .mockResolvedValueOnce(json({ ...authMetadata, issuer: 'https://other.example' }));
  await expect(begin(runtime)).rejects.toMatchObject({
    stage: 'discovery',
    reason: 'issuer_mismatch',
  });
  mockRequest
    .mockResolvedValueOnce(json({ resource: endpointUrl, authorization_servers: [issuer] }))
    .mockResolvedValueOnce(json({ ...authMetadata, code_challenge_methods_supported: ['plain'] }));
  await expect(begin(runtime)).rejects.toMatchObject({
    stage: 'metadata',
    reason: 'pkce_unsupported',
  });
  await expect(
    runtime.begin({ name: 'Server', endpointUrl, clientId: 'https://client.example/' }),
  ).rejects.toMatchObject({ stage: 'configuration', reason: 'invalid_client_metadata' });
  await expect(
    runtime.begin({
      name: 'Server',
      endpointUrl,
      headers: { Authorization: 'Bearer secret-token' },
    }),
  ).rejects.toMatchObject({ stage: 'configuration', reason: 'authorization_header_conflict' });
  await runtime.stop();
});

it.each([
  ['https://user:pass@other.example/mcp?secret=1#frag', 'https://other.example/mcp'],
  ['/mcp/', 'https://mcp.example/mcp/'],
])(
  'reports the corrected endpoint after a redirect to %s without following',
  async (location, suggestedUrl) => {
    mockExpoFetch.mockResolvedValueOnce(new Response(null, { status: 307, headers: { location } }));
    const runtime = new McpOAuthRuntime();
    await expect(begin(runtime)).rejects.toMatchObject({ location: suggestedUrl });
    expect(mockExpoFetch).toHaveBeenCalledTimes(1);
    expect(mockRequest).not.toHaveBeenCalled();
    await runtime.stop();
  },
);

it('closes the MCP challenge stream without waiting for data', async () => {
  const cancel = jest.fn();
  mockExpoFetch.mockResolvedValueOnce(
    new Response(new ReadableStream({ cancel }), {
      headers: { 'Content-Type': 'text/event-stream' },
    }),
  );
  const runtime = new McpOAuthRuntime();
  await begin(runtime);
  expect(cancel).toHaveBeenCalledTimes(1);
  await runtime.stop();
});

it.each(['state', 'iss'] as const)(
  'rejects a mismatched %s before exchanging a code',
  async (parameter) => {
    const runtime = new McpOAuthRuntime();
    const { attempt, callback } = await begin(runtime);
    callback.searchParams.set(parameter, 'https://different.example');
    await expect(runtime.complete(attempt.attemptId, callback.href)).rejects.toMatchObject({
      code: 'invalid_response',
    });
    expect(callsTo('/token')).toHaveLength(0);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    await runtime.stop();
  },
);

it.each([
  ['access_denied', 'cancelled', undefined],
  ['invalid_scope', 'configuration', 'invalid_scope'],
  ['server_error', 'network', 'server_error'],
])('handles callback error %s without echoing the description', async (parameter, code, reason) => {
  const runtime = new McpOAuthRuntime();
  const { attempt, callback } = await begin(runtime);
  callback.searchParams.delete('code');
  callback.searchParams.set('error', parameter);
  callback.searchParams.set('error_description', 'private callback text');
  const failure = await runtime
    .complete(attempt.attemptId, callback.href)
    .catch((error: unknown) => error);
  expect(failure).toMatchObject({ code, stage: 'callback', reason });
  expect(JSON.stringify(failure)).not.toContain('private');
  await runtime.stop();
});

it('preserves the real token failure status and allowlisted reason', async () => {
  const runtime = new McpOAuthRuntime();
  const { attempt, callback } = await begin(runtime);
  mockRequest.mockResolvedValueOnce(
    json({ error: 'invalid_grant', error_description: 'private text' }, 400),
  );
  const failure = await runtime
    .complete(attempt.attemptId, callback.href)
    .catch((error: unknown) => error);
  expect(failure).toMatchObject({
    code: 'reauthorize',
    stage: 'token_exchange',
    reason: 'invalid_grant',
    statusCode: 400,
  });
  expect(JSON.stringify(failure)).not.toContain('private');
  await runtime.stop();
});

it('binds grants to the endpoint and never restores one revoked during a shared refresh', async () => {
  const runtime = new McpOAuthRuntime();
  const { attempt, callback } = await begin(runtime);
  mockRequest.mockResolvedValueOnce(json({ ...token, expires_in: 0 }));
  const oauth = await runtime.complete(attempt.attemptId, callback.href);
  expect(JSON.stringify(oauth)).not.toContain(token.access_token);
  const signal = new AbortController().signal;
  await expect(
    runtime.token({ endpointUrl: 'https://different.example/mcp', oauth }, signal),
  ).rejects.toMatchObject({ code: 'reauthorize' });
  let release!: (response: ReturnType<typeof json>) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  mockRequest.mockImplementationOnce(() => {
    entered();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const config = { endpointUrl, oauth };
  const settled = Promise.allSettled([
    runtime.token(config, signal),
    runtime.token(config, signal),
  ]);
  await started;
  await runtime.remove(oauth.authorizationId);
  release(json(token));
  expect((await settled).every((item) => item.status === 'rejected')).toBe(true);
  expect(callsTo('/token')).toHaveLength(2);
  expect(storage.size).toBe(0);
  await runtime.stop();
});
