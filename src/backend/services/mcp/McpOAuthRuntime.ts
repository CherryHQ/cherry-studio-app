import {
  checkResourceAllowed,
  computeScopeUnion,
  discoverOAuthServerInfo,
  exchangeAuthorization,
  InsecureTokenEndpointError,
  IssuerMismatchError,
  OAuthError,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  registerClient,
  RegistrationRejectedError,
  validateAuthorizationResponseIssuer,
  validateClientMetadataUrl,
  type AuthorizationServerMetadata,
  type FetchLike,
  type OAuthClientInformation,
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

import { assertMcpOAuthUrl, createMcpOAuthFetch } from './mcpOAuthFetch';

const STORAGE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const ATTEMPT_LIFETIME_MS = 10 * 60 * 1000;
const secretKey = (id: string) => profileScopedName(`mcp-oauth.${z.uuidv4().parse(id)}`);
const secret = z.string().min(1).max(65_536).regex(/^\S+$/);

const GrantSchema = z.object({
  version: z.literal(1),
  endpointUrl: z.url(),
  resource: z.url().optional(),
  client: z.object({ client_id: z.string().min(1), client_secret: secret.optional() }),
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
  abort: AbortController;
  expiresAt: number;
  input: McpOAuthStartInput;
  previous?: McpServer;
  state: string;
  verifier: string;
  redirectUrl: string;
  metadata: AuthorizationServerMetadata;
  resource?: string;
  client: OAuthClientInformation;
  completing: boolean;
  scope?: string;
};

const SAFE_OAUTH_TOKEN_PATTERN = /^[a-z0-9_]{1,64}$/i;
const SAFE_SYSTEM_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,48}$/;
const CALLBACK_CONFIG_ERRORS = new Set([
  'invalid_request',
  'unauthorized_client',
  'unsupported_response_type',
  'invalid_scope',
]);
const CALLBACK_SERVER_ERRORS = new Set(['server_error', 'temporarily_unavailable']);

function isWithinOrigin(from: URL, to: URL): boolean {
  if (from.protocol === to.protocol && from.host === to.host) return true;
  return (
    from.protocol === 'http:' &&
    to.protocol === 'https:' &&
    from.hostname === to.hostname &&
    !from.port &&
    !to.port
  );
}

function parseRegistrationErrorCode(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === 'string' && SAFE_OAUTH_TOKEN_PATTERN.test(parsed.error)) {
      return parsed.error;
    }
  } catch {
    // Non-JSON error bodies are never echoed verbatim.
  }
  return undefined;
}

/**
 * Extracts only closed, non-secret diagnostic facts (HTTP status, OAuth/system code, timeout/network kind)
 * so callers and logs can explain why OAuth failed without leaking tokens or attacker-controlled text.
 */
function sanitizeOAuthCause(error: unknown, fallbackMessage: string): Error {
  if (isHttpError(error)) {
    return Object.assign(
      new Error(
        `OAuth HTTP ${error.kind}${error.status !== undefined ? ` (${error.status})` : ''}`,
      ),
      {
        name: 'HttpError',
        kind: error.kind,
        ...(error.status !== undefined ? { status: error.status } : {}),
        ...(error.code && SAFE_SYSTEM_CODE_PATTERN.test(error.code) ? { code: error.code } : {}),
      },
    );
  }
  if (RegistrationRejectedError.isInstance(error)) {
    const oauthCode = parseRegistrationErrorCode(error.body);
    return Object.assign(new Error(`OAuth registration rejected (HTTP ${error.status})`), {
      status: error.status,
      ...(oauthCode ? { code: oauthCode } : {}),
    });
  }
  if (error instanceof OAuthError) {
    const safeCode = SAFE_OAUTH_TOKEN_PATTERN.test(error.code) ? error.code : undefined;
    return Object.assign(new Error(safeCode ? `OAuth error: ${safeCode}` : fallbackMessage), {
      ...(safeCode ? { code: safeCode } : {}),
    });
  }
  if (IssuerMismatchError.isInstance(error)) {
    return Object.assign(new Error(`OAuth issuer mismatch (${error.kind})`), {
      code: 'issuer_mismatch',
    });
  }
  if (InsecureTokenEndpointError.isInstance(error)) {
    return Object.assign(new Error('OAuth token endpoint must use HTTPS'), {
      code: 'https_required',
    });
  }
  if (error instanceof Error) {
    const record = error as {
      code?: unknown;
      kind?: unknown;
      status?: unknown;
      statusCode?: unknown;
    };
    const status =
      typeof record.status === 'number' &&
      Number.isSafeInteger(record.status) &&
      record.status >= 100 &&
      record.status <= 599
        ? record.status
        : typeof record.statusCode === 'number' &&
            Number.isSafeInteger(record.statusCode) &&
            record.statusCode >= 100 &&
            record.statusCode <= 599
          ? record.statusCode
          : /^HTTP (\d{3})\b/.exec(error.message)?.[1]
            ? Number(/^HTTP (\d{3})\b/.exec(error.message)![1])
            : undefined;
    const code =
      typeof record.code === 'string' && SAFE_SYSTEM_CODE_PATTERN.test(record.code)
        ? record.code
        : undefined;
    const isTimeout = error.name === 'TimeoutError' || record.kind === 'timeout';
    return Object.assign(
      new Error(status !== undefined ? `${fallbackMessage} (HTTP ${status})` : fallbackMessage),
      {
        ...(isTimeout ? { name: 'TimeoutError', kind: 'timeout' } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(code ? { code } : {}),
      },
    );
  }
  return new Error(fallbackMessage);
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
    const parsed = GrantSchema.safeParse(JSON.parse(value));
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
    operation: (fetchFn: FetchLike, setStage: (stage: McpAuthorizationStage) => void) => Promise<T>,
  ): Promise<T> {
    let stage: McpAuthorizationStage = initialStage;
    const setStage = (next: McpAuthorizationStage) => {
      stage = next;
    };
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30_000);
    const combined = AbortSignal.any([signal, abort.signal, this.lifetime.signal]);
    const fetchFn: FetchLike = async (input, init) => {
      const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      return this.fetchOAuth(input, {
        ...init,
        signal: requestSignal ? AbortSignal.any([combined, requestSignal]) : combined,
      });
    };
    try {
      combined.throwIfAborted();
      return await operation(fetchFn, setStage);
    } catch (error) {
      if (signal.aborted || this.lifetime.signal.aborted)
        throw new McpAuthorizationError('cancelled', { stage });
      if (error instanceof McpAuthorizationError || error instanceof McpRedirectError) throw error;
      if (abort.signal.aborted) {
        throw new McpAuthorizationError('network', {
          stage,
          cause: Object.assign(new Error(`OAuth ${stage} timed out`), {
            name: 'HttpError',
            kind: 'timeout',
            code: 'ETIMEDOUT',
          }),
        });
      }
      if (isHttpError(error) && error.kind === 'invalid_response') {
        throw new McpAuthorizationError('invalid_response', {
          stage,
          cause: sanitizeOAuthCause(error, 'Invalid OAuth response'),
        });
      }
      if (RegistrationRejectedError.isInstance(error)) {
        const oauthCode = parseRegistrationErrorCode(error.body);
        throw new McpAuthorizationError(
          error.status >= 400 && error.status < 500 ? 'configuration' : 'network',
          {
            stage: 'registration',
            detailCode: oauthCode ?? 'registration_rejected',
            cause: sanitizeOAuthCause(error, 'Dynamic client registration rejected'),
          },
        );
      }
      if (IssuerMismatchError.isInstance(error)) {
        throw new McpAuthorizationError(
          error.kind === 'metadata' ? 'configuration' : 'invalid_response',
          {
            stage,
            detailCode: 'issuer_mismatch',
            cause: sanitizeOAuthCause(error, 'Authorization server issuer mismatch'),
          },
        );
      }
      if (InsecureTokenEndpointError.isInstance(error)) {
        throw new McpAuthorizationError('configuration', {
          stage,
          detailCode: 'https_required',
          cause: sanitizeOAuthCause(error, 'Token endpoint must use HTTPS'),
        });
      }
      if (error instanceof OAuthError) {
        if (['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(error.code)) {
          throw new McpAuthorizationError('reauthorize', {
            stage,
            detailCode: error.code,
            cause: sanitizeOAuthCause(error, 'OAuth reauthorization required'),
          });
        }
        if (['invalid_client_metadata', 'invalid_redirect_uri'].includes(error.code)) {
          throw new McpAuthorizationError('configuration', {
            stage,
            detailCode: error.code,
            cause: sanitizeOAuthCause(error, 'Invalid OAuth client configuration'),
          });
        }
        throw new McpAuthorizationError('network', {
          stage,
          detailCode: SAFE_OAUTH_TOKEN_PATTERN.test(error.code) ? error.code : undefined,
          cause: sanitizeOAuthCause(error, `OAuth ${stage} failed`),
        });
      }
      // SDK and HTTP errors may contain tokens, metadata, or attacker-controlled callback text.
      throw new McpAuthorizationError('network', {
        stage,
        cause: sanitizeOAuthCause(error, `OAuth ${stage} failed`),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async begin(input: McpOAuthStartInput, previous?: McpServer) {
    const endpoint = assertMcpOAuthUrl(input.endpointUrl, 'configuration');
    if (!input.name.trim()) {
      throw new McpAuthorizationError('configuration', {
        stage: 'configuration',
        detailCode: 'name_required',
        cause: new Error('Server name is required'),
      });
    }
    if (Object.keys(input.headers ?? {}).some((key) => key.toLowerCase() === 'authorization')) {
      throw new McpAuthorizationError('configuration', {
        stage: 'configuration',
        detailCode: 'authorization_header_conflict',
        cause: new Error('Manual Authorization header cannot be combined with OAuth'),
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
    const prior =
      previous?.origin !== 'builtin' && previous?.oauth
        ? await this.read(previous.oauth.authorizationId).catch(() => undefined)
        : undefined;
    const discovered = await this.network('probe', abort.signal, async (fetchFn, setStage) => {
      // This read-only probe obtains RFC 9728 challenge routing and operation scopes. Never send a token here.
      const probeAbort = new AbortController();
      const probeTimer = setTimeout(() => probeAbort.abort(), 15_000);
      let challengeParams: ReturnType<typeof extractWWWAuthenticateParams> = {};
      try {
        // The MCP endpoint can return an open SSE stream. Read only challenge headers here;
        // metadata, registration, and token requests below use the shared HTTP transport.
        const probeSignal = AbortSignal.any([
          abort.signal,
          probeAbort.signal,
          this.lifetime.signal,
        ]);
        let probeTarget = input.endpointUrl;
        for (let hop = 0; hop < 2; hop += 1) {
          const response = await expoFetch(probeTarget, {
            method: 'GET',
            redirect: 'manual',
            headers: { ...input.headers, Accept: 'application/json, text/event-stream' },
            signal: probeSignal,
          });
          const location =
            response.status >= 300 && response.status < 400
              ? response.headers.get('location')
              : null;
          if (location) {
            await response.body?.cancel().catch(() => undefined);
            const target = new URL(location, probeTarget);
            if (!isWithinOrigin(endpoint, target)) {
              target.username = target.password = target.search = target.hash = '';
              throw new McpRedirectError(target.href);
            }
            probeTarget = target.href;
            continue;
          }
          if (response.status === 401 || response.status === 403)
            challengeParams = extractWWWAuthenticateParams(response);
          await response.body?.cancel().catch(() => undefined);
          break;
        }
      } catch (error) {
        if (probeAbort.signal.aborted && !abort.signal.aborted && !this.lifetime.signal.aborted) {
          throw Object.assign(new Error('OAuth endpoint probe timed out'), {
            name: 'HttpError',
            kind: 'timeout',
            code: 'ETIMEDOUT',
          });
        }
        throw error;
      } finally {
        clearTimeout(probeTimer);
      }

      setStage('discovery');
      const info = await discoverOAuthServerInfo(input.endpointUrl, {
        resourceMetadataUrl: challengeParams.resourceMetadataUrl,
        fetchFn,
      });
      const metadata = info.authorizationServerMetadata;
      if (!metadata) {
        throw new McpAuthorizationError('configuration', {
          stage: 'discovery',
          detailCode: 'metadata_missing',
          cause: new Error('Authorization server metadata was not found'),
        });
      }
      const resource = info.resourceMetadata?.resource;
      if (
        info.resourceMetadata &&
        (!resource ||
          !checkResourceAllowed({
            requestedResource: input.endpointUrl,
            configuredResource: resource,
          }))
      ) {
        throw new McpAuthorizationError('configuration', {
          stage: 'discovery',
          detailCode: 'resource_mismatch',
          cause: new Error('Protected resource metadata does not match the server URL'),
        });
      }

      setStage('metadata');
      assertMcpOAuthUrl(metadata.issuer, 'metadata');
      assertMcpOAuthUrl(metadata.authorization_endpoint, 'metadata');
      assertMcpOAuthUrl(metadata.token_endpoint, 'metadata');
      if (!metadata.response_types_supported.includes('code')) {
        throw new McpAuthorizationError('configuration', {
          stage: 'metadata',
          detailCode: 'unsupported_response_type',
          cause: new Error('Authorization server does not support response_type=code'),
        });
      }
      if (!metadata.code_challenge_methods_supported?.includes('S256')) {
        throw new McpAuthorizationError('configuration', {
          stage: 'metadata',
          detailCode: 'pkce_unsupported',
          cause: new Error('Authorization server does not advertise PKCE S256 support'),
        });
      }
      const scope = computeScopeUnion(
        challengeParams.scope ?? info.resourceMetadata?.scopes_supported?.join(' '),
        prior?.tokens.scope,
        prior?.requiredScope,
      );
      let client: OAuthClientInformation;
      if (input.clientId?.trim()) {
        setStage('configuration');
        const clientId = input.clientId.trim();
        if (prior?.client.client_id === clientId && prior.metadata.issuer !== metadata.issuer) {
          throw new McpAuthorizationError('configuration', {
            stage: 'configuration',
            detailCode: 'issuer_mismatch',
            cause: new Error('Authorization server issuer changed for existing client'),
          });
        }
        if (clientId.startsWith('https://')) validateClientMetadataUrl(clientId);
        client = { client_id: clientId };
      } else {
        setStage('registration');
        if (!metadata.registration_endpoint) {
          throw new McpAuthorizationError('configuration', {
            stage: 'registration',
            detailCode: 'registration_unsupported',
            cause: new Error('Authorization server does not advertise a registration endpoint'),
          });
        }
        const grantTypes =
          metadata.grant_types_supported &&
          !metadata.grant_types_supported.includes('refresh_token')
            ? ['authorization_code']
            : ['authorization_code', 'refresh_token'];
        const supportedAuthMethods = metadata.token_endpoint_auth_methods_supported;
        const preferredAuthMethod =
          supportedAuthMethods && !supportedAuthMethods.includes('none')
            ? supportedAuthMethods.includes('client_secret_post')
              ? 'client_secret_post'
              : supportedAuthMethods.includes('client_secret_basic')
                ? 'client_secret_basic'
                : 'none'
            : 'none';
        const registration = await registerClient(info.authorizationServerUrl, {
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
        const registeredAuthMethod = registration.token_endpoint_auth_method;
        if (!registeredAuthMethod || registeredAuthMethod === 'none') {
          client = registration.client_secret
            ? { client_id: registration.client_id, client_secret: registration.client_secret }
            : { client_id: registration.client_id };
        } else if (
          (registeredAuthMethod === 'client_secret_post' ||
            registeredAuthMethod === 'client_secret_basic') &&
          registration.client_secret
        ) {
          client = {
            client_id: registration.client_id,
            client_secret: registration.client_secret,
          };
        } else {
          throw new McpAuthorizationError('configuration', {
            stage: 'registration',
            detailCode: 'unsupported_auth_method',
            cause: new Error('Authorization server required an unsupported client auth method'),
          });
        }
      }
      return { metadata, resource, client, scope };
    });
    this.lifetime.signal.throwIfAborted();
    const url = new URL(discovered.metadata.authorization_endpoint);
    for (const [key, value] of Object.entries({
      response_type: 'code',
      client_id: discovered.client.client_id,
      redirect_uri: redirectUrl,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...(discovered.resource && { resource: discovered.resource }),
      ...(discovered.scope && { scope: discovered.scope }),
    }))
      url.searchParams.set(key, value);
    const attemptId = randomUUID();
    this.attempts.set(attemptId, {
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
          detailCode: 'invalid_callback',
          cause: new Error('Authorization callback did not match the pending request'),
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
        if (CALLBACK_CONFIG_ERRORS.has(callbackError)) {
          throw new McpAuthorizationError('configuration', {
            stage: 'callback',
            detailCode: callbackError,
            cause: Object.assign(new Error(`OAuth callback error: ${callbackError}`), {
              code: callbackError,
            }),
          });
        }
        if (CALLBACK_SERVER_ERRORS.has(callbackError)) {
          throw new McpAuthorizationError('network', {
            stage: 'callback',
            detailCode: callbackError,
            cause: Object.assign(new Error(`OAuth callback error: ${callbackError}`), {
              code: callbackError,
            }),
          });
        }
        throw new McpAuthorizationError('invalid_response', {
          stage: 'callback',
          detailCode: 'callback_error',
          cause: new Error('Authorization server returned an unrecognized error'),
        });
      }
      if (!url.searchParams.get('code')) {
        throw new McpAuthorizationError('invalid_response', {
          stage: 'callback',
          detailCode: 'missing_code',
          cause: new Error('Authorization callback did not include an authorization code'),
        });
      }
    } catch (error) {
      this.cancel(attemptId);
      if (error instanceof McpAuthorizationError) throw error;
      if (IssuerMismatchError.isInstance(error)) {
        throw new McpAuthorizationError('invalid_response', {
          stage: 'callback',
          detailCode: 'issuer_mismatch',
          cause: sanitizeOAuthCause(error, 'Authorization callback issuer mismatch'),
        });
      }
      throw new McpAuthorizationError('invalid_response', {
        stage: 'callback',
        detailCode: 'invalid_callback',
        cause: new Error('Authorization callback could not be parsed'),
      });
    }
    attempt.completing = true;
    try {
      const startedAt = Date.now();
      const tokens = await this.network('token_exchange', attempt.abort.signal, (fetchFn) =>
        exchangeAuthorization(attempt.metadata.issuer, {
          metadata: attempt.metadata,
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
      const authorizationId = randomUUID();
      const grant = this.withTokens(
        {
          version: 1,
          endpointUrl: attempt.input.endpointUrl,
          ...(attempt.resource ? { resource: attempt.resource } : {}),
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
        clientId: attempt.client.client_id,
        input: attempt.input,
        previous: attempt.previous,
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
          metadata: grant.metadata,
          clientInformation: grant.client,
          refreshToken: grant.tokens.refresh_token!,
          resource: grant.resource,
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
