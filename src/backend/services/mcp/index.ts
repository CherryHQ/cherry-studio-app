import {
  checkResourceAllowed,
  computeScopeUnion,
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  InsecureTokenEndpointError,
  IssuerMismatchError,
  LATEST_PROTOCOL_VERSION,
  OAuthError,
  refreshAuthorization,
  registerClient,
  RegistrationRejectedError,
  resourceUrlFromServerUrl,
  validateAuthorizationResponseIssuer,
  validateClientMetadataUrl,
  type AuthorizationServerMetadata,
  type FetchLike,
  type OAuthTokens,
} from '@modelcontextprotocol/client';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import * as z from 'zod';

import { isHttpError } from '@/backend/services/http';
import { createPkceChallenge, nativeCallbackUrl, randomOauthValue } from '@/backend/utils/oauth';
import {
  McpAuthorizationError,
  McpRedirectError,
  type McpAuthorizationStage,
  type McpConnectionConfig,
  type McpOAuthStartInput,
} from '@/shared/contracts/mcp';
import { profileScopedName } from '@/shared/data/activeProfile';
import type { McpServer } from '@/shared/data/types/mcpServer';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import { assertMcpOAuthUrl, createMcpOAuthFetch } from './mcpOAuthFetch';

const STORAGE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const ATTEMPT_LIFETIME_MS = 10 * 60 * 1000;
const secretKey = (id: string) => profileScopedName(`mcp-oauth.${z.uuidv4().parse(id)}`);
const secret = z.string().min(1).max(65_536).regex(/^\S+$/);

const ClientAuthMethod = z.enum(['none', 'client_secret_post', 'client_secret_basic']);
const ClientSchema = z.object({
  client_id: z.string().min(1),
  client_secret: secret.optional(),
  token_endpoint_auth_method: ClientAuthMethod.optional(),
});

const GrantSchema = z.object({
  version: z.literal(1),
  endpointUrl: z.url(),
  resource: z.url().optional(),
  client: ClientSchema,
  // Keep only fields used after discovery. Both OAuth and OIDC discovery are handled by the SDK.
  metadata: z.object({
    issuer: z.url(),
    authorization_endpoint: z.url(),
    token_endpoint: z.url(),
    response_types_supported: z.array(z.string()),
    token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
    authorization_response_iss_parameter_supported: z.boolean().optional(),
  }),
  tokens: z.object({
    access_token: secret,
    refresh_token: secret.optional(),
    token_type: z.string().refine((value) => value.toLowerCase() === 'bearer'),
    scope: z.string().optional(),
  }),
  expiresAt: z.number().finite().optional(),
  rejected: z.boolean().optional(),
  requiredScope: z.string().optional(),
});
type Grant = z.infer<typeof GrantSchema>;
type Attempt = {
  check?: () => void;
  abort: AbortController;
  expiresAt: number;
  input: McpOAuthStartInput;
  previous?: McpServer;
  configuredClientId?: string;
  state: string;
  verifier: string;
  redirectUrl: string;
  metadata: AuthorizationServerMetadata;
  resource: string;
  client: Grant['client'];
  completing: boolean;
  scope?: string;
};

function projectOAuthError(
  error: unknown,
  stage: McpAuthorizationStage,
  statusCode?: number,
): McpAuthorizationError {
  if (error instanceof McpAuthorizationError) return error;
  if (RegistrationRejectedError.isInstance(error)) {
    const statusCode = error.status;
    if (statusCode === 429 || (statusCode >= 500 && statusCode !== 501))
      return new McpAuthorizationError('network', { stage, statusCode });
    if ([404, 405, 501].includes(statusCode)) {
      return new McpAuthorizationError('configuration', {
        stage,
        reason: 'registration_unsupported',
        statusCode,
      });
    }
    let reason: unknown;
    try {
      reason = JSON.parse(error.body)?.error;
    } catch {
      // Only known OAuth codes from a JSON body are retained.
    }
    return new McpAuthorizationError(
      statusCode >= 400 && statusCode < 500 ? 'configuration' : 'invalid_response',
      {
        stage,
        statusCode,
        reason:
          reason === 'invalid_redirect_uri'
            ? 'redirect_uri_rejected'
            : reason === 'invalid_client_metadata'
              ? reason
              : undefined,
      },
    );
  }
  const facts = { stage, statusCode };
  if (IssuerMismatchError.isInstance(error)) {
    return new McpAuthorizationError(stage === 'callback' ? 'invalid_response' : 'configuration', {
      ...facts,
      reason: 'issuer_mismatch',
    });
  }
  if (InsecureTokenEndpointError.isInstance(error)) {
    return new McpAuthorizationError('configuration', { ...facts, reason: 'https_required' });
  }
  if (error instanceof OAuthError) {
    switch (error.code) {
      case 'invalid_grant':
      case 'invalid_client':
      case 'unauthorized_client':
        return new McpAuthorizationError('reauthorize', { ...facts, reason: error.code });
      case 'invalid_client_metadata':
        return new McpAuthorizationError('configuration', { ...facts, reason: error.code });
      case 'invalid_redirect_uri':
        return new McpAuthorizationError('configuration', {
          ...facts,
          reason: 'redirect_uri_rejected',
        });
    }
  }
  if (isHttpError(error)) {
    return new McpAuthorizationError(
      error.kind === 'invalid_response' ? 'invalid_response' : 'network',
      {
        stage,
        statusCode: error.status ?? statusCode,
        reason: error.kind === 'timeout' ? 'timeout' : undefined,
      },
    );
  }
  const invalidJson =
    error && typeof error === 'object' && 'name' in error && error.name === 'SyntaxError';
  return new McpAuthorizationError(
    invalidJson || error instanceof z.ZodError ? 'invalid_response' : 'network',
    facts,
  );
}

function tokenMetadata(grant: Pick<Grant, 'client' | 'metadata'>) {
  const method = grant.client.token_endpoint_auth_method;
  // An explicit per-client registration overrides the server's general defaults.
  return method
    ? { ...grant.metadata, token_endpoint_auth_methods_supported: [method] }
    : grant.metadata;
}

async function probeChallenge(
  endpoint: URL,
  headers: McpOAuthStartInput['headers'],
  signal: AbortSignal,
) {
  const request: RequestInit = {
    redirect: 'manual',
    credentials: 'omit',
    headers: { ...headers, Accept: 'application/json, text/event-stream' },
    signal,
  };
  const inspect = async (response: Response) => {
    const location =
      response.status >= 300 && response.status < 400 && response.headers.get('location');
    const authenticate =
      response.status === 401 || response.status === 403
        ? response.headers.get('www-authenticate')
        : null;
    const challenge =
      authenticate && /^(Bearer|DPoP)(?:\s|$)/i.test(authenticate)
        ? extractWWWAuthenticateParams(response)
        : undefined;
    await response.body?.cancel().catch(() => undefined);
    if (location) {
      const target = new URL(location, endpoint);
      target.username = target.password = target.search = target.hash = '';
      throw new McpRedirectError(target.href);
    }
    if (
      challenge &&
      authenticate &&
      !challenge.resourceMetadataUrl &&
      /(?:^|[\s,])resource_metadata\s*=/i.test(authenticate)
    ) {
      throw new McpAuthorizationError('invalid_response', { stage: 'discovery' });
    }
    return challenge;
  };
  const getChallenge = await inspect(await expoFetch(endpoint.href, { ...request, method: 'GET' }));
  if (getChallenge) return getChallenge;
  return inspect(
    await expoFetch(endpoint.href, {
      ...request,
      method: 'POST',
      headers: { ...request.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: LATEST_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'Cherry Studio', version: '1' },
        },
      }),
    }),
  );
}

async function discoverProtectedResource(
  endpoint: URL,
  advertised: URL | undefined,
  fetchFn: FetchLike,
) {
  if (advertised) assertMcpOAuthUrl(advertised, 'discovery');
  let missing = false;
  try {
    return await discoverOAuthProtectedResourceMetadata(
      endpoint,
      { resourceMetadataUrl: advertised },
      async (url, init) => {
        missing = false;
        const response = await fetchFn(url, init);
        missing = !advertised && response.status === 404;
        // The SDK falls back on several non-success statuses. Only a well-known 404 signals absence.
        if (!response.ok && !missing) {
          throw new McpAuthorizationError('network', {
            stage: 'discovery',
            statusCode: response.status,
          });
        }
        return response;
      },
    );
  } catch (error) {
    if (!missing) throw error;
    return undefined;
  }
}

function callbackUrl(): string {
  const url = nativeCallbackUrl('plugins/mcp/oauth-callback');
  if (!url) throw new McpAuthorizationError('unavailable', { stage: 'configuration' });
  return url;
}

/** Native credentials and interactive attempts, owned and disposed by the MCP runtime. */
export class McpOAuthRuntime {
  private readonly lifetime = new AbortController();
  private readonly fetchOAuth = createMcpOAuthFetch();
  private readonly attempts = new Map<string, Attempt>();
  private readonly revoked = new Set<string>();
  private readonly refreshes = new Map<string, Promise<Grant>>();
  private storageTail: Promise<unknown> = Promise.resolve();

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.storageTail.catch(() => undefined).then(operation);
    this.storageTail = result;
    return result;
  }

  private async read(id: string): Promise<Grant> {
    if (this.revoked.has(id) || this.lifetime.signal.aborted)
      throw new McpAuthorizationError('reauthorize');
    const value = await SecureStore.getItemAsync(secretKey(id), STORAGE_OPTIONS);
    if (!value) throw new McpAuthorizationError('reauthorize');
    const json = safeParseJson(value);
    if (!json.ok) throw new McpAuthorizationError('reauthorize');
    const parsed = GrantSchema.safeParse(json.value);
    if (!parsed.success) throw new McpAuthorizationError('reauthorize');
    return parsed.data;
  }

  private async write(id: string, grant: Grant): Promise<void> {
    if (this.revoked.has(id) || this.lifetime.signal.aborted)
      throw new McpAuthorizationError('cancelled');
    await SecureStore.setItemAsync(
      secretKey(id),
      JSON.stringify(GrantSchema.parse(grant)),
      STORAGE_OPTIONS,
    );
  }

  /** Bound an OAuth network operation, including body reads; browser waiting has its own lifetime. */
  private async network<T>(
    initialStage: McpAuthorizationStage,
    signal: AbortSignal,
    operation: (
      fetchFn: FetchLike,
      setStage: (stage: McpAuthorizationStage) => void,
      signal: AbortSignal,
    ) => Promise<T>,
  ): Promise<T> {
    let stage = initialStage;
    let statusCode: number | undefined;
    const setStage = (next: McpAuthorizationStage) => {
      stage = next;
      statusCode = undefined;
    };
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30_000);
    const combined = AbortSignal.any([signal, abort.signal, this.lifetime.signal]);
    const fetchFn: FetchLike = async (input, init) => {
      const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      statusCode = undefined;
      const response = await this.fetchOAuth(input, {
        ...init,
        signal: requestSignal ? AbortSignal.any([combined, requestSignal]) : combined,
      });
      if (!response.ok) statusCode = response.status;
      return response;
    };
    try {
      combined.throwIfAborted();
      return await operation(fetchFn, setStage, combined);
    } catch (error) {
      if (signal.aborted || this.lifetime.signal.aborted)
        throw new McpAuthorizationError('cancelled', { stage });
      if (error instanceof McpRedirectError) throw error;
      if (abort.signal.aborted)
        throw new McpAuthorizationError('network', { stage, reason: 'timeout' });
      throw projectOAuthError(error, stage, statusCode);
    } finally {
      clearTimeout(timer);
    }
  }

  async begin(input: McpOAuthStartInput, previous?: McpServer, check?: () => void) {
    const endpoint = assertMcpOAuthUrl(input.endpointUrl, 'configuration');
    if (!input.name.trim())
      throw new McpAuthorizationError('configuration', { stage: 'configuration' });
    if (Object.keys(input.headers ?? {}).some((key) => key.toLowerCase() === 'authorization')) {
      throw new McpAuthorizationError('configuration', {
        stage: 'configuration',
        reason: 'authorization_header_conflict',
      });
    }
    for (const [id, attempt] of this.attempts) {
      if (attempt.expiresAt <= Date.now() || attempt.input.serverId === input.serverId)
        this.cancel(id);
    }
    if (this.attempts.size >= 4)
      throw new McpAuthorizationError('unavailable', { stage: 'configuration' });
    const abort = new AbortController();
    const redirectUrl = callbackUrl();
    const state = randomOauthValue();
    const { verifier, challenge } = await createPkceChallenge();
    const previousReference = previous?.origin !== 'builtin' ? previous?.oauth : undefined;
    const prior = previousReference
      ? await this.read(previousReference.authorizationId).catch(() => undefined)
      : undefined;
    const discovered = await this.network(
      'probe',
      abort.signal,
      async (fetchFn, setStage, signal) => {
        const challengeParams = await probeChallenge(endpoint, input.headers, signal);
        setStage('discovery');
        const resourceMetadata = await discoverProtectedResource(
          endpoint,
          challengeParams?.resourceMetadataUrl,
          fetchFn,
        );
        const resource = resourceMetadata?.resource ?? resourceUrlFromServerUrl(endpoint).href;
        assertMcpOAuthUrl(resource, 'discovery');
        if (!checkResourceAllowed({ requestedResource: endpoint, configuredResource: resource })) {
          throw new McpAuthorizationError('configuration', {
            stage: 'discovery',
            reason: 'resource_mismatch',
          });
        }
        const authorizationServer = resourceMetadata
          ? resourceMetadata.authorization_servers?.[0]
          : new URL('/', endpoint).href;
        const metadata =
          authorizationServer &&
          (await discoverAuthorizationServerMetadata(
            assertMcpOAuthUrl(authorizationServer, 'discovery').href,
            { fetchFn },
          ));
        if (!metadata || !authorizationServer) {
          throw new McpAuthorizationError('configuration', {
            stage: 'discovery',
            reason: 'metadata_missing',
          });
        }

        setStage('metadata');
        assertMcpOAuthUrl(metadata.issuer, 'metadata');
        assertMcpOAuthUrl(metadata.authorization_endpoint, 'metadata');
        assertMcpOAuthUrl(metadata.token_endpoint, 'metadata');
        if (!metadata.response_types_supported.includes('code')) {
          throw new McpAuthorizationError('configuration', {
            stage: 'metadata',
            reason: 'unsupported_response_type',
          });
        }
        if (!metadata.code_challenge_methods_supported?.includes('S256')) {
          throw new McpAuthorizationError('configuration', {
            stage: 'metadata',
            reason: 'pkce_unsupported',
          });
        }
        const enteredClientId = input.clientId?.trim() || undefined;
        const priorClient = prior?.client;
        const priorUsedRegistration = Boolean(
          priorClient?.client_secret || priorClient?.token_endpoint_auth_method,
        );
        // Older records exposed the registered ID as a public client ID in the editor.
        const legacyRegisteredId =
          enteredClientId === previousReference?.clientId &&
          enteredClientId === priorClient?.client_id &&
          priorUsedRegistration;
        const configuredClientId = legacyRegisteredId ? undefined : enteredClientId;
        const reuseGrant =
          prior?.endpointUrl === input.endpointUrl &&
          prior.metadata.issuer === metadata.issuer &&
          (enteredClientId
            ? enteredClientId === prior.client.client_id
            : priorUsedRegistration || !previousReference?.clientId);
        const scope = computeScopeUnion(
          challengeParams?.scope ?? resourceMetadata?.scopes_supported?.join(' '),
          reuseGrant ? prior.tokens.scope : undefined,
          reuseGrant ? prior.requiredScope : undefined,
        );
        let client: Grant['client'];
        if (reuseGrant) {
          client = prior.client;
        } else if (configuredClientId) {
          setStage('configuration');
          if (configuredClientId.startsWith('https://'))
            validateClientMetadataUrl(configuredClientId);
          client = { client_id: configuredClientId };
        } else {
          setStage('registration');
          if (!metadata.registration_endpoint) {
            throw new McpAuthorizationError('configuration', {
              stage: 'registration',
              reason: 'registration_unsupported',
            });
          }
          assertMcpOAuthUrl(metadata.registration_endpoint, 'registration');
          const grantTypes =
            metadata.grant_types_supported &&
            !metadata.grant_types_supported.includes('refresh_token')
              ? ['authorization_code']
              : ['authorization_code', 'refresh_token'];
          const supportedAuthMethods = metadata.token_endpoint_auth_methods_supported;
          const preferredAuthMethod =
            ['none', 'client_secret_post', 'client_secret_basic'].find((method) =>
              supportedAuthMethods?.includes(method),
            ) ?? 'none';
          const registration = await registerClient(authorizationServer, {
            metadata,
            scope,
            fetchFn,
            clientMetadata: {
              client_name: 'Cherry Studio',
              client_uri: 'https://github.com/CherryHQ/cherry-studio-app',
              redirect_uris: [redirectUrl],
              response_types: ['code'],
              grant_types: grantTypes,
              application_type: 'native',
              token_endpoint_auth_method: preferredAuthMethod,
            },
          });
          const method = ClientAuthMethod.safeParse(
            registration.token_endpoint_auth_method ?? preferredAuthMethod,
          );
          if (!method.success || (method.data !== 'none' && !registration.client_secret)) {
            throw new McpAuthorizationError('configuration', {
              stage: 'registration',
              reason: 'unsupported_auth_method',
            });
          }
          client = {
            client_id: registration.client_id,
            client_secret: registration.client_secret,
            token_endpoint_auth_method: method.data,
          };
        }
        return { metadata, resource, client, configuredClientId, scope };
      },
    );
    this.lifetime.signal.throwIfAborted();
    const url = new URL(discovered.metadata.authorization_endpoint);
    for (const [key, value] of Object.entries({
      response_type: 'code',
      client_id: discovered.client.client_id,
      redirect_uri: redirectUrl,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: discovered.resource,
      ...(discovered.scope && { scope: discovered.scope }),
    }))
      url.searchParams.set(key, value);
    const attemptId = randomUUID();
    check?.();
    this.attempts.set(attemptId, {
      check,
      abort,
      input: { ...input, headers: { ...input.headers } },
      previous,
      state,
      verifier,
      redirectUrl,
      ...discovered,
      expiresAt: Date.now() + ATTEMPT_LIFETIME_MS,
      completing: false,
    });
    return { attemptId, authorizationUrl: url.href, redirectUrl };
  }

  async complete(attemptId: string, callback: string) {
    const attempt = this.attempts.get(attemptId);
    if (!attempt || attempt.completing || attempt.expiresAt <= Date.now())
      throw new McpAuthorizationError('cancelled', { stage: 'callback' });
    let url: URL;
    const expected = new URL(attempt.redirectUrl);
    try {
      url = new URL(callback);
      if (
        url.protocol !== expected.protocol ||
        url.host !== expected.host ||
        url.pathname !== expected.pathname ||
        url.hash ||
        url.searchParams.getAll('state').length !== 1 ||
        url.searchParams.get('state') !== attempt.state ||
        url.searchParams.getAll('iss').length > 1 ||
        url.searchParams.getAll('code').length > 1
      ) {
        throw new McpAuthorizationError('invalid_response', {
          stage: 'callback',
          reason: 'invalid_callback',
        });
      }
      validateAuthorizationResponseIssuer({
        iss: url.searchParams.get('iss') ?? undefined,
        expectedIssuer: attempt.metadata.issuer,
        issParameterSupported:
          attempt.metadata.authorization_response_iss_parameter_supported === true,
      });
      const callbackError = url.searchParams.get('error');
      if (callbackError !== null) {
        if (callbackError === 'access_denied') {
          throw new McpAuthorizationError('cancelled', { stage: 'callback' });
        }
        switch (callbackError) {
          case 'invalid_request':
          case 'unauthorized_client':
          case 'unsupported_response_type':
          case 'invalid_scope':
            throw new McpAuthorizationError('configuration', {
              stage: 'callback',
              reason: callbackError,
            });
          case 'server_error':
          case 'temporarily_unavailable':
            throw new McpAuthorizationError('network', {
              stage: 'callback',
              reason: callbackError,
            });
        }
        throw new McpAuthorizationError('invalid_response', {
          stage: 'callback',
          reason: 'callback_error',
        });
      }
      if (!url.searchParams.get('code')) {
        throw new McpAuthorizationError('invalid_response', {
          stage: 'callback',
          reason: 'missing_code',
        });
      }
    } catch (error) {
      this.cancel(attemptId);
      if (error instanceof McpAuthorizationError) throw error;
      if (IssuerMismatchError.isInstance(error)) throw projectOAuthError(error, 'callback');
      throw new McpAuthorizationError('invalid_response', {
        stage: 'callback',
        reason: 'invalid_callback',
      });
    }
    attempt.completing = true;
    try {
      attempt.check?.();
      const startedAt = Date.now();
      const tokens = await this.network('token_exchange', attempt.abort.signal, (fetchFn) =>
        exchangeAuthorization(attempt.metadata.issuer, {
          metadata: tokenMetadata(attempt),
          clientInformation: attempt.client,
          authorizationCode: url.searchParams.get('code')!,
          iss: url.searchParams.get('iss') ?? undefined,
          codeVerifier: attempt.verifier,
          redirectUri: attempt.redirectUrl,
          resource: attempt.resource,
          fetchFn,
        }),
      );
      attempt.abort.signal.throwIfAborted();
      attempt.check?.();
      const authorizationId = randomUUID();
      const grant = this.withTokens(
        {
          version: 1,
          endpointUrl: attempt.input.endpointUrl,
          resource: attempt.resource,
          metadata: attempt.metadata,
          client: attempt.client,
          tokens,
        },
        { ...tokens, scope: tokens.scope ?? attempt.scope },
        startedAt,
      );
      await this.serialize(() => this.write(authorizationId, grant));
      if (attempt.abort.signal.aborted) {
        await this.remove(authorizationId);
        throw new McpAuthorizationError('cancelled', { stage: 'token_exchange' });
      }
      return {
        authorizationId,
        clientId: attempt.configuredClientId,
        input: attempt.input,
        previous: attempt.previous,
        ...(attempt.check ? { check: attempt.check } : {}),
      };
    } finally {
      this.attempts.delete(attemptId);
    }
  }

  cancel(attemptId: string): void {
    this.attempts.get(attemptId)?.abort.abort();
    this.attempts.delete(attemptId);
  }

  findAttempt(callback: string): string | undefined {
    let state: string | null;
    try {
      state = new URL(callback).searchParams.get('state');
    } catch {
      return undefined;
    }
    for (const [id, attempt] of this.attempts) if (attempt.state === state) return id;
    return undefined;
  }

  private withTokens(grant: Grant, tokens: OAuthTokens, startedAt: number): Grant {
    return GrantSchema.parse({
      ...grant,
      tokens: { ...tokens, scope: tokens.scope ?? grant.tokens.scope },
      rejected: false,
      expiresAt: tokens.expires_in === undefined ? undefined : startedAt + tokens.expires_in * 1000,
    });
  }

  async token(config: McpConnectionConfig, signal: AbortSignal): Promise<string | undefined> {
    const id = config.oauth?.authorizationId;
    if (!id) return undefined;
    let grant = await this.read(id);
    if (grant.endpointUrl !== config.endpointUrl || grant.rejected)
      throw new McpAuthorizationError('reauthorize');
    if (grant.expiresAt !== undefined && grant.expiresAt <= Date.now() + 30_000) {
      let refresh = this.refreshes.get(id);
      if (!refresh) {
        refresh = this.refresh(id, grant).finally(() => {
          this.refreshes.delete(id);
        });
        this.refreshes.set(id, refresh);
      }
      grant = await refresh;
    }
    signal.throwIfAborted();
    if (this.revoked.has(id)) throw new McpAuthorizationError('reauthorize');
    return grant.tokens.access_token;
  }

  private async refresh(id: string, grant: Grant): Promise<Grant> {
    if (!grant.tokens.refresh_token)
      throw new McpAuthorizationError('reauthorize', { stage: 'token_refresh' });
    try {
      const startedAt = Date.now();
      const tokens = await this.network('token_refresh', this.lifetime.signal, (fetchFn) =>
        refreshAuthorization(grant.metadata.issuer, {
          metadata: tokenMetadata(grant),
          clientInformation: grant.client,
          refreshToken: grant.tokens.refresh_token!,
          resource: grant.resource ?? resourceUrlFromServerUrl(grant.endpointUrl).href,
          fetchFn,
        }),
      );
      const next = this.withTokens(grant, tokens, startedAt);
      await this.serialize(() => this.write(id, next));
      return next;
    } catch (error) {
      if (!(error instanceof McpAuthorizationError) || error.code !== 'reauthorize') throw error;
      await this.serialize(async () => {
        if (!this.revoked.has(id) && !this.lifetime.signal.aborted)
          await this.write(id, { ...grant, rejected: true });
      });
      throw error;
    }
  }

  async rejected(config: McpConnectionConfig, token: string, response: Response): Promise<void> {
    const id = config.oauth?.authorizationId;
    if (!id) return;
    const challenge = extractWWWAuthenticateParams(response);
    await this.serialize(async () => {
      const current = await this.read(id);
      if (current.tokens.access_token === token)
        await this.write(id, {
          ...current,
          rejected: true,
          requiredScope: computeScopeUnion(current.requiredScope, challenge.scope),
        });
    });
  }

  remove(id: string): Promise<void> {
    this.revoked.add(id);
    return this.serialize(() => SecureStore.deleteItemAsync(secretKey(id), STORAGE_OPTIONS));
  }

  async stop(): Promise<void> {
    this.lifetime.abort();
    for (const id of this.attempts.keys()) this.cancel(id);
    await Promise.allSettled(this.refreshes.values());
    await this.storageTail.catch(() => undefined);
  }
}
