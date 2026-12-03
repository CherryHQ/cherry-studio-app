import * as z from 'zod';

import { createHttpClient } from '@/backend/services/http';
import { AccountError } from '@/shared/contracts/account';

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

const SSO_PATH = '/auth/casdoor';
const SSO_AUTHORIZATION_PATH = '/login/oauth/authorize';

/**
 * The v2 private deployment's password exchanges and browser single sign-on; credentials never
 * leave this service route.
 */
export function createPrivateAccountApi(baseUrl: string) {
  const client = createHttpClient({ baseUrl, timeoutMs: 20_000 });
  const probe = createHttpClient({ baseUrl, timeoutMs: 20_000, statusPolicy: 'all' });
  const exchange = async (path: string, body: Record<string, string>) => {
    const response = await client.request<unknown>({
      method: 'POST',
      path,
      body,
      credentials: 'omit',
      redirect: 'error',
      maxResponseBytes: 1024 * 1024,
    });
    const parsed = TokenResponseSchema.safeParse(response.data);
    if (!parsed.success) throw new AccountError('response', { cause: parsed.error });
    const value = parsed.data;
    const accessToken = value.accessToken ?? value.access_token;
    if (!accessToken) throw new AccountError('response');
    return {
      accessToken,
      refreshToken: value.refreshToken ?? value.refresh_token ?? null,
      serverUniqueId: value.serverUniqueId ?? value.server_unique_id ?? null,
      user: value.user,
    };
  };
  return {
    signIn: (username: string, password: string) => exchange('/auth/login', { username, password }),
    refresh: (refreshToken: string) => exchange('/auth/refresh', { refreshToken }),
    /** A deployment with single sign-on redirects its sign-in page to Casdoor's authorization. */
    supportsSso: async () => {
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
    },
    /** The server returns the access token to `redirectUri` in its `token` query parameter. */
    ssoUrl: (redirectUri: string) =>
      `${baseUrl}${SSO_PATH}?${new URLSearchParams({ client: 'web', redirect_uri: redirectUri })}`,
  };
}
