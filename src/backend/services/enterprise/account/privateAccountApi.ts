import { loggerService } from '@logger';
import * as z from 'zod';

import { createHttpClient } from '@/backend/services/http';
import { AccountError } from '@/shared/contracts/account';

const logger = loggerService.withContext('PrivateAccountApi');

export const PrivateUserSchema = z.object({
  id: z.union([z.string().min(1), z.number()]).transform(String),
  username: z.string().nullish(),
});

export const PrivateCredentialsSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().nullable(),
  serverUniqueId: z.string().min(1),
  user: PrivateUserSchema,
});
export type PrivateCredentials = z.infer<typeof PrivateCredentialsSchema>;

const TokenResponseSchema = z.object({
  accessToken: z.string().min(1).optional(),
  access_token: z.string().min(1).optional(),
  refreshToken: z.string().nullish(),
  refresh_token: z.string().nullish(),
  serverUniqueId: z.string().nullish(),
  server_unique_id: z.string().nullish(),
  user: PrivateUserSchema,
});

/**
 * Servers before PKCE single sign-on omit `browserSso`, and servers before required single sign-on
 * omit `passwordLogin`; a malformed value reads as omitted.
 */
const ClientVersionSchema = z.object({
  browserSso: z.object({ protocol: z.string() }).nullish().catch(undefined),
  passwordLogin: z.boolean().optional().catch(undefined),
});

const SSO_PATH = '/auth/casdoor';
const SSO_AUTHORIZATION_PATH = '/login/oauth/authorize';
const SSO_START_PATH = '/auth/sso/start';
const exchangePaths = {
  password: '/auth/login',
  refresh: '/auth/refresh',
  sso: '/auth/sso/exchange',
} as const;

/** Only fixed categories may enter diagnostics. A private server can return arbitrary content. */
function exchangeFailureReason(data: unknown, field: string | undefined) {
  if (typeof data === 'string') return 'text_response';
  switch (field) {
    case undefined:
      return 'missing_access_token';
    case 'accessToken':
    case 'access_token':
      return 'invalid_access_token';
    case 'refreshToken':
    case 'refresh_token':
      return 'invalid_refresh_token';
    case 'serverUniqueId':
    case 'server_unique_id':
      return 'invalid_server_id';
    case 'user':
      return 'invalid_user';
    case 'user.id':
      return 'invalid_user_id';
    case 'user.username':
      return 'invalid_username';
    default:
      return 'invalid_response';
  }
}

/**
 * `code` returns an authorization code that the app redeems with its PKCE verifier; `token`
 * returns the access token itself on the callback, as servers before PKCE do.
 */
export type PrivateSsoProtocol = 'code' | 'token';

/** How a deployment accepts sign-in, as its unauthenticated endpoints describe it. */
export type PrivateSignInMethods = {
  sso: PrivateSsoProtocol | null;
  /** False only when the server says members must use single sign-on. */
  canUsePassword: boolean;
};

export type PrivateSsoExchange = {
  code: string;
  state: string;
  redirectUri: string;
  codeVerifier: string;
};

/**
 * The v2 private deployment's password exchanges and browser single sign-on; credentials never
 * leave this service route.
 */
export function createPrivateAccountApi(baseUrl: string) {
  const client = createHttpClient({ baseUrl, timeoutMs: 20_000 });
  const probe = createHttpClient({ baseUrl, timeoutMs: 20_000, statusPolicy: 'all' });
  const exchange = async (phase: keyof typeof exchangePaths, body: Record<string, string>) => {
    const response = await client.request<unknown>({
      method: 'POST',
      path: exchangePaths[phase],
      body,
      credentials: 'omit',
      redirect: 'error',
      maxResponseBytes: 1024 * 1024,
    });
    const parsed = TokenResponseSchema.safeParse(response.data);
    const accessToken = parsed.data?.accessToken ?? parsed.data?.access_token;
    if (!parsed.success || !accessToken) {
      logger.warn('Invalid private account response', {
        operation: 'account.private.exchange',
        phase,
        reasonCode: exchangeFailureReason(response.data, parsed.error?.issues[0]?.path.join('.')),
        statusCode: response.status,
      });
      throw new AccountError('response', { cause: parsed.error });
    }
    const value = parsed.data;
    return {
      accessToken,
      refreshToken: value.refreshToken ?? value.refresh_token ?? null,
      serverUniqueId: value.serverUniqueId ?? value.server_unique_id ?? null,
      user: value.user,
    };
  };
  /** A deployment with token single sign-on redirects its sign-in page to Casdoor's authorization. */
  const offersTokenSso = async () => {
    const response = await probe.request<string>({
      method: 'GET',
      path: SSO_PATH,
      query: { client: 'web' },
      credentials: 'omit',
      redirect: 'manual',
      responseType: 'text',
      maxResponseBytes: 64 * 1024,
      truncateResponse: true,
    });
    return (
      response.status >= 300 &&
      response.status < 400 &&
      (response.headers.location ?? '').includes(SSO_AUTHORIZATION_PATH)
    );
  };
  return {
    signIn: (username: string, password: string) => exchange('password', { username, password }),
    refresh: (refreshToken: string) => exchange('refresh', { refreshToken }),
    /**
     * The single sign-on this deployment offers. `/client/version` names PKCE when the server has
     * it and null when it has none; a server that names neither is probed at `/auth/casdoor`.
     * Password sign-in stays available unless `/client/version` sets `passwordLogin` to false.
     */
    readSignInMethods: async (): Promise<PrivateSignInMethods> => {
      const response = await probe.request<unknown>({
        method: 'GET',
        path: '/client/version',
        credentials: 'omit',
        // A redirect, such as a proxy sending unknown paths to a login page, names neither.
        redirect: 'manual',
        maxResponseBytes: 1024 * 1024,
      });
      const parsed =
        response.status >= 200 && response.status < 300
          ? ClientVersionSchema.safeParse(response.data)
          : undefined;
      const version = parsed?.success ? parsed.data : undefined;
      const canUsePassword = version?.passwordLogin !== false;
      const browserSso = version?.browserSso;
      if (browserSso?.protocol === 'authorization-code-pkce')
        return { sso: 'code', canUsePassword };
      if (browserSso === null) return { sso: null, canUsePassword };
      return { sso: (await offersTokenSso()) ? 'token' : null, canUsePassword };
    },
    /** The server returns the access token to `redirectUri` in its `token` query parameter. */
    tokenSsoUrl: (redirectUri: string) =>
      `${baseUrl}${SSO_PATH}?${new URLSearchParams({ client: 'web', redirect_uri: redirectUri })}`,
    /** The server returns `code` and `state` to `redirectUri`, bound to this S256 challenge. */
    codeSsoUrl: ({
      redirectUri,
      state,
      codeChallenge,
    }: {
      redirectUri: string;
      state: string;
      codeChallenge: string;
    }) =>
      `${baseUrl}${SSO_START_PATH}?${new URLSearchParams({
        redirect_uri: redirectUri,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      })}`,
    /** Redeems a single sign-on code once, with the verifier of the challenge it was issued for. */
    exchangeSsoCode: (input: PrivateSsoExchange) => exchange('sso', input),
  };
}
