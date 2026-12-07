import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  IssuerMismatchError,
  OAuthError,
  OAuthErrorCode,
  refreshAuthorization,
  registerClient,
  RegistrationRejectedError,
} from '@modelcontextprotocol/client';
import * as SecureStore from 'expo-secure-store';

import { createHttpClient, HttpError } from '@/backend/services/http';
import { McpAuthorizationError, McpRedirectError } from '@/shared/contracts/mcp';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import { McpOAuthRuntime } from '../McpOAuthRuntime';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { scheme: 'cherrystudio-dev' } },
}));
const mockExpoFetch = jest.fn();
jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockExpoFetch(...args) }));
jest.mock('@modelcontextprotocol/client', () => ({
  ...jest.requireActual('@modelcontextprotocol/client'),
  discoverOAuthServerInfo: jest.fn(),
  exchangeAuthorization: jest.fn(),
  refreshAuthorization: jest.fn(),
  registerClient: jest.fn(),
}));
const mockRequest = jest.fn();
jest.mock('@/backend/services/http/createHttpClient', () => ({
  createHttpClient: jest.fn(() => ({ request: mockRequest })),
}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  getRandomBytes: () => new Uint8Array(32).fill(7),
  digestStringAsync: async () => 'Y2hhbGxlbmdl',
  randomUUID: jest.fn(() => '00000000-0000-4000-8000-000000000001'),
}));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const endpointUrl = 'https://mcp.example/mcp';
const issuer = 'https://auth.example';
const token = { access_token: 'test-access', refresh_token: 'test-refresh', token_type: 'Bearer' };
const storage = new Map<string, string>();
beforeEach(() => {
  setActiveProfile(LOCAL_PROFILE);
  jest.clearAllMocks();
  mockExpoFetch.mockResolvedValue(new Response(null, { status: 401 }));
  storage.clear();
  mockRequest.mockResolvedValue({ data: '{}', headers: {}, status: 200 });
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => storage.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
    storage.set(key, value);
  });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
    storage.delete(key);
  });
  jest.mocked(discoverOAuthServerInfo).mockResolvedValue({
    authorizationServerUrl: issuer,
    resourceMetadata: { resource: endpointUrl, authorization_servers: [issuer] },
    authorizationServerMetadata: {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    },
  });
  jest.mocked(exchangeAuthorization).mockResolvedValue(token);
});
afterEach(() => setActiveProfile(LOCAL_PROFILE));
async function begin(runtime: McpOAuthRuntime) {
  const attempt = await runtime.begin({ name: 'Server', endpointUrl, clientId: 'public-client' });
  const callback = new URL(attempt.redirectUrl);
  callback.searchParams.set('state', new URL(attempt.authorizationUrl).searchParams.get('state')!);
  callback.searchParams.set('code', 'test-code');
  callback.searchParams.set('iss', issuer);
  return { attempt, callback };
}

describe('native remote MCP authorization', () => {
  it('isolates grants by profile while keeping previously published local keys reachable', async () => {
    const local = new McpOAuthRuntime();
    const started = await begin(local);
    const grant = await local.complete(started.attempt.attemptId, started.callback.href);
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
    jest.mocked(exchangeAuthorization).mockResolvedValue({ ...token, access_token: 'enterprise' });
    const next = await begin(enterprise);
    await enterprise.complete(next.attempt.attemptId, next.callback.href);
    await expect(enterprise.token(config, new AbortController().signal)).resolves.toBe(
      'enterprise',
    );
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

  it('routes SDK discovery, registration, exchange and refresh through the shared HTTP transport', async () => {
    const discovery =
      await jest.mocked(discoverOAuthServerInfo).getMockImplementation()!(endpointUrl);
    jest.mocked(discoverOAuthServerInfo).mockImplementationOnce(async (_url, options) => {
      await options!.fetchFn!(`${endpointUrl}/metadata`);
      await options!.fetchFn!(`${issuer}/.well-known/oauth-authorization-server`);
      return {
        ...discovery,
        authorizationServerMetadata: {
          ...discovery.authorizationServerMetadata!,
          registration_endpoint: `${issuer}/register`,
        },
      };
    });
    jest.mocked(registerClient).mockImplementationOnce(async (_url, options) => {
      await options.fetchFn!(`${issuer}/register`, {
        method: 'POST',
        body: JSON.stringify(options.clientMetadata),
        headers: { 'Content-Type': 'application/json' },
      });
      return { ...options.clientMetadata, client_id: 'registered-client' };
    });
    jest.mocked(exchangeAuthorization).mockImplementationOnce(async (_url, options) => {
      await options.fetchFn!(`${issuer}/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: options.authorizationCode,
        }),
      });
      return { ...token, expires_in: 0 };
    });
    jest.mocked(refreshAuthorization).mockImplementationOnce(async (_url, options) => {
      await options.fetchFn!(`${issuer}/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: options.refreshToken,
        }),
      });
      return token;
    });
    const runtime = new McpOAuthRuntime();
    const attempt = await runtime.begin({ name: 'Server', endpointUrl });
    const callback = new URL(attempt.redirectUrl);
    callback.searchParams.set(
      'state',
      new URL(attempt.authorizationUrl).searchParams.get('state')!,
    );
    callback.searchParams.set('code', 'test-code');
    callback.searchParams.set('iss', issuer);
    const grant = await runtime.complete(attempt.attemptId, callback.href);
    await expect(
      runtime.token({ endpointUrl, oauth: grant }, new AbortController().signal),
    ).resolves.toBe('test-access');
    expect(jest.mocked(createHttpClient).mock.calls).toEqual([
      [{ baseUrl: 'https://mcp.example', statusPolicy: 'all' }],
      [{ baseUrl: issuer, statusPolicy: 'all' }],
    ]);
    expect(mockRequest.mock.calls.map(([request]) => request.path)).toEqual([
      '/mcp/metadata',
      '/.well-known/oauth-authorization-server',
      '/register',
      '/token',
      '/token',
    ]);
    // Only the MCP challenge probe can open a stream and uses the specialized fetch path.
    expect(mockExpoFetch).toHaveBeenCalledTimes(1);
    expect(mockExpoFetch).toHaveBeenCalledWith(
      endpointUrl,
      expect.objectContaining({ method: 'GET' }),
    );
    await runtime.stop();
  });

  it('maps the shared response-size failure to the safe authorization error', async () => {
    jest.mocked(discoverOAuthServerInfo).mockImplementationOnce(async (_url, options) => {
      await options!.fetchFn!(`${issuer}/metadata`);
      throw new Error('Unreachable');
    });
    mockRequest.mockRejectedValueOnce(
      new HttpError('Oversized response.', { kind: 'invalid_response' }),
    );
    const runtime = new McpOAuthRuntime();
    await expect(begin(runtime)).rejects.toMatchObject({ code: 'invalid_response' });
    expect(mockRequest).toHaveBeenCalledTimes(1);
    await runtime.stop();
  });

  it('closes the MCP challenge stream without waiting for its body to finish', async () => {
    const cancel = jest.fn();
    mockExpoFetch.mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel }), {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    const runtime = new McpOAuthRuntime();
    const { attempt } = await begin(runtime);
    expect(cancel).toHaveBeenCalledTimes(1);
    runtime.cancel(attempt.attemptId);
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
      expect(exchangeAuthorization).not.toHaveBeenCalled();
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
      await runtime.stop();
    },
  );

  it('binds the grant to the endpoint and stores secrets only in native credential storage', async () => {
    const runtime = new McpOAuthRuntime();
    const { attempt, callback } = await begin(runtime);
    const authorization = new URL(attempt.authorizationUrl);
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorization.searchParams.get('resource')).toBe(endpointUrl);
    const result = await runtime.complete(attempt.attemptId, callback.href);
    expect(JSON.stringify(result)).not.toContain('test-access');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      expect.stringContaining(result.authorizationId),
      expect.stringContaining('test-access'),
      { keychainAccessible: 'device-only' },
    );
    const config = {
      endpointUrl,
      oauth: { authorizationId: result.authorizationId, clientId: result.clientId },
    };
    await expect(runtime.token(config, new AbortController().signal)).resolves.toBe('test-access');
    await expect(
      runtime.token(
        { ...config, endpointUrl: 'https://different.example/mcp' },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'reauthorize' });
    await runtime.remove(result.authorizationId);
    await expect(runtime.token(config, new AbortController().signal)).rejects.toMatchObject({
      code: 'reauthorize',
    });
    await runtime.stop();
  });

  it('shares refresh work and never restores a grant revoked while refresh was pending', async () => {
    const runtime = new McpOAuthRuntime();
    jest.mocked(exchangeAuthorization).mockResolvedValue({ ...token, expires_in: 0 });
    const { attempt, callback } = await begin(runtime);
    const result = await runtime.complete(attempt.attemptId, callback.href);
    const config = {
      endpointUrl,
      oauth: { authorizationId: result.authorizationId, clientId: result.clientId },
    };
    let release!: (value: typeof token) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    jest.mocked(refreshAuthorization).mockImplementation(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const settled = Promise.allSettled([
      runtime.token(config, new AbortController().signal),
      runtime.token(config, new AbortController().signal),
    ]);
    await started;
    await runtime.remove(result.authorizationId);
    release(token);
    expect((await settled).every((item) => item.status === 'rejected')).toBe(true);
    expect(refreshAuthorization).toHaveBeenCalledTimes(1);
    expect(storage.size).toBe(0);
    await runtime.stop();
  });

  it('preserves stage, detailCode, and sanitized cause for discovery, registration, and metadata errors', async () => {
    const runtime = new McpOAuthRuntime();
    try {
      // Missing authorization server metadata
      jest.mocked(discoverOAuthServerInfo).mockResolvedValueOnce({
        authorizationServerUrl: issuer,
        resourceMetadata: undefined,
        authorizationServerMetadata: undefined,
      });
      await expect(runtime.begin({ name: 'Server', endpointUrl })).rejects.toMatchObject({
        code: 'configuration',
        stage: 'discovery',
        detailCode: 'metadata_missing',
      });

      // Metadata issuer mismatch is configuration, not generic network
      jest
        .mocked(discoverOAuthServerInfo)
        .mockRejectedValueOnce(
          new IssuerMismatchError('metadata', issuer, 'https://other.example'),
        );
      await expect(runtime.begin({ name: 'Server', endpointUrl })).rejects.toMatchObject({
        code: 'configuration',
        stage: 'discovery',
        detailCode: 'issuer_mismatch',
      });

      // Dynamic client registration unsupported
      await expect(runtime.begin({ name: 'Server', endpointUrl })).rejects.toMatchObject({
        code: 'configuration',
        stage: 'registration',
        detailCode: 'registration_unsupported',
      });

      // Dynamic client registration rejected with HTTP 400 invalid_redirect_uri
      const baseDiscovery =
        await jest.mocked(discoverOAuthServerInfo).getMockImplementation()!(endpointUrl);
      jest.mocked(discoverOAuthServerInfo).mockResolvedValueOnce({
        ...baseDiscovery,
        authorizationServerMetadata: {
          ...baseDiscovery.authorizationServerMetadata!,
          registration_endpoint: `${issuer}/register`,
        },
      });
      jest.mocked(registerClient).mockRejectedValueOnce(
        new RegistrationRejectedError({
          status: 400,
          body: JSON.stringify({
            error: 'invalid_redirect_uri',
            error_description: 'Custom scheme redirect URIs are not permitted',
          }),
          submittedMetadata: { redirect_uris: ['cherrystudio-dev://plugins/mcp/oauth-callback'] },
        }),
      );
      const regError = await runtime
        .begin({ name: 'Server', endpointUrl })
        .catch((error: unknown) => error);
      expect(regError).toBeInstanceOf(McpAuthorizationError);
      expect(regError).toMatchObject({
        code: 'configuration',
        stage: 'registration',
        detailCode: 'invalid_redirect_uri',
      });
      expect((regError as McpAuthorizationError).cause).toMatchObject({
        status: 400,
        code: 'invalid_redirect_uri',
      });

      // Invalid HTTPS client metadata URL is configuration, not network
      await expect(
        runtime.begin({ name: 'Server', endpointUrl, clientId: 'https://client.example/' }),
      ).rejects.toMatchObject({
        code: 'configuration',
        stage: 'configuration',
        detailCode: 'invalid_client_metadata',
      });

      // Manual Authorization header combined with OAuth
      await expect(
        runtime.begin({
          name: 'Server',
          endpointUrl,
          headers: { Authorization: 'Bearer secret-token' },
        }),
      ).rejects.toMatchObject({
        code: 'configuration',
        stage: 'configuration',
        detailCode: 'authorization_header_conflict',
      });
    } finally {
      await runtime.stop();
    }
  });

  it('surfaces cross-origin probe redirects as McpRedirectError and follows same-origin redirects', async () => {
    const runtime = new McpOAuthRuntime();
    try {
      mockExpoFetch.mockResolvedValueOnce(
        new Response(null, {
          status: 307,
          headers: { location: 'https://user:pass@other.example/mcp?secret=1#frag' },
        }),
      );
      const moved = await begin(runtime).catch((error: unknown) => error);
      expect(moved).toBeInstanceOf(McpRedirectError);
      expect((moved as McpRedirectError).location).toBe('https://other.example/mcp');

      // Same-origin redirect canonicalization succeeds and reads the 401 challenge on target
      mockExpoFetch
        .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: '/mcp/' } }))
        .mockResolvedValueOnce(
          new Response(null, {
            status: 401,
            headers: {
              'www-authenticate': `Bearer resource_metadata="https://mcp.example/.well-known/oauth-protected-resource", scope="mcp:tools"`,
            },
          }),
        );
      const { attempt } = await begin(runtime);
      expect(new URL(attempt.authorizationUrl).searchParams.get('scope')).toBe('mcp:tools');
      runtime.cancel(attempt.attemptId);
    } finally {
      await runtime.stop();
    }
  });

  it('supports RFC 8414 servers without RFC 9728 protected resource metadata and confidential DCR clients', async () => {
    const runtime = new McpOAuthRuntime();
    try {
      jest.mocked(discoverOAuthServerInfo).mockResolvedValueOnce({
        authorizationServerUrl: 'https://mcp.example/',
        resourceMetadata: undefined,
        authorizationServerMetadata: {
          issuer: 'https://mcp.example',
          authorization_endpoint: 'https://mcp.example/authorize',
          token_endpoint: 'https://mcp.example/token',
          registration_endpoint: 'https://mcp.example/register',
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code'],
          token_endpoint_auth_methods_supported: ['client_secret_post'],
          code_challenge_methods_supported: ['S256'],
          authorization_response_iss_parameter_supported: true,
        },
      });
      jest.mocked(registerClient).mockResolvedValueOnce({
        client_id: 'dcr-client',
        client_secret: 'dcr-secret-value',
        token_endpoint_auth_method: 'client_secret_post',
        redirect_uris: ['cherrystudio-dev://plugins/mcp/oauth-callback'],
      });

      const attempt = await runtime.begin({ name: 'Server', endpointUrl });
      expect(jest.mocked(registerClient)).toHaveBeenCalledWith(
        'https://mcp.example/',
        expect.objectContaining({
          clientMetadata: expect.objectContaining({
            grant_types: ['authorization_code'],
            token_endpoint_auth_method: 'client_secret_post',
          }),
        }),
      );
      const authUrl = new URL(attempt.authorizationUrl);
      expect(authUrl.searchParams.has('resource')).toBe(false);

      const callback = new URL(attempt.redirectUrl);
      callback.searchParams.set('state', authUrl.searchParams.get('state')!);
      callback.searchParams.set('code', 'test-code');
      callback.searchParams.set('iss', 'https://mcp.example');
      const result = await runtime.complete(attempt.attemptId, callback.href);
      expect(JSON.stringify(result)).not.toContain('dcr-secret-value');
      expect(jest.mocked(exchangeAuthorization)).toHaveBeenCalledWith(
        'https://mcp.example',
        expect.objectContaining({
          clientInformation: { client_id: 'dcr-client', client_secret: 'dcr-secret-value' },
          resource: undefined,
        }),
      );
    } finally {
      await runtime.stop();
    }
  });

  it('classifies OAuth callback errors instead of silently treating them as user cancellation', async () => {
    const runtime = new McpOAuthRuntime();
    try {
      // User denial stays cancelled
      const denied = await begin(runtime);
      denied.callback.searchParams.delete('code');
      denied.callback.searchParams.set('error', 'access_denied');
      await expect(
        runtime.complete(denied.attempt.attemptId, denied.callback.href),
      ).rejects.toMatchObject({
        code: 'cancelled',
        stage: 'callback',
      });

      // Server configuration callback error is NOT swallowed as cancelled
      const badScope = await begin(runtime);
      badScope.callback.searchParams.delete('code');
      badScope.callback.searchParams.set('error', 'invalid_scope');
      badScope.callback.searchParams.set('error_description', 'attacker controlled text');
      const scopeErr = await runtime
        .complete(badScope.attempt.attemptId, badScope.callback.href)
        .catch((error: unknown) => error);
      expect(scopeErr).toMatchObject({
        code: 'configuration',
        stage: 'callback',
        detailCode: 'invalid_scope',
      });
      expect(JSON.stringify(scopeErr)).not.toContain('attacker controlled text');

      // Server-side callback error surfaces as network failure with stage
      const serverErr = await begin(runtime);
      serverErr.callback.searchParams.delete('code');
      serverErr.callback.searchParams.set('error', 'server_error');
      await expect(
        runtime.complete(serverErr.attempt.attemptId, serverErr.callback.href),
      ).rejects.toMatchObject({
        code: 'network',
        stage: 'callback',
        detailCode: 'server_error',
      });

      // Token exchange OAuthError preserves stage and sanitized code without leaking raw description
      const exchangeFail = await begin(runtime);
      jest
        .mocked(exchangeAuthorization)
        .mockRejectedValueOnce(new OAuthError(OAuthErrorCode.InvalidGrant, 'token=secret-123'));
      const exErr = await runtime
        .complete(exchangeFail.attempt.attemptId, exchangeFail.callback.href)
        .catch((error: unknown) => error);
      expect(exErr).toMatchObject({
        code: 'reauthorize',
        stage: 'token_exchange',
      });
      expect((exErr as McpAuthorizationError).cause).toMatchObject({ code: 'invalid_grant' });
      expect(
        String(((exErr as McpAuthorizationError).cause as Error)?.message ?? ''),
      ).not.toContain('secret-123');
    } finally {
      await runtime.stop();
    }
  });
});
