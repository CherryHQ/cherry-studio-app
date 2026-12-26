import { createHttpClient, type HttpResponse } from '@/backend/services/http';
import { installLogWriter } from '@/shared/core/logger/LoggerService';

import { createPrivateAccountApi } from '../privateAccountApi';

jest.mock('@/backend/services/http', () => ({ createHttpClient: jest.fn() }));

describe('private account protocol', () => {
  const request = jest.fn<Promise<HttpResponse<unknown>>, [unknown]>();
  beforeEach(() => {
    request.mockReset();
    jest
      .mocked(createHttpClient)
      .mockReturnValue({ request } as ReturnType<typeof createHttpClient>);
  });

  it('uses the v2 password endpoint and accepts its token spelling and numeric user id', async () => {
    request.mockResolvedValue({
      data: { access_token: 'access', refresh_token: 'refresh', user: { id: 42, username: 'Ada' } },
      status: 200,
      headers: {},
    });
    const api = createPrivateAccountApi('https://private.example.com/api');
    await expect(api.signIn('Ada', 'secret')).resolves.toEqual({
      accessToken: 'access',
      refreshToken: 'refresh',
      serverUniqueId: null,
      user: { id: '42', username: 'Ada' },
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/auth/login',
        method: 'POST',
        body: { username: 'Ada', password: 'secret' },
        credentials: 'omit',
        redirect: 'error',
      }),
    );
  });

  it('refreshes with the refresh token in the body and no password or browser session', async () => {
    request.mockResolvedValue({
      data: { accessToken: 'next', user: { id: '42' } },
      status: 200,
      headers: {},
    });
    const api = createPrivateAccountApi('https://private.example.com');
    await expect(api.refresh('refresh')).resolves.toMatchObject({
      accessToken: 'next',
      refreshToken: null,
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/auth/refresh', body: { refreshToken: 'refresh' } }),
    );
  });

  const pkce = { browserSso: { provider: 'casdoor', protocol: 'authorization-code-pkce' } };
  it.each([
    ['names PKCE', pkce, 'code'],
    ['names no single sign-on', { browserSso: null }, null],
  ])('reads single sign-on from a version that %s', async (_case, data, expected) => {
    request.mockResolvedValue({ data, status: 200, headers: {} });
    const api = createPrivateAccountApi('https://private.example.com/api');
    await expect(api.readSignInMethods()).resolves.toEqual({ sso: expected, canUsePassword: true });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/client/version',
        credentials: 'omit',
        redirect: 'manual',
      }),
    );
  });

  it.each([
    ['false', false, false],
    ['true', true, true],
    ['a string', 'false', true],
    ['missing', undefined, true],
  ])(
    'allows password sign-in unless passwordLogin is false (%s)',
    async (_case, value, expected) => {
      request.mockResolvedValue({
        data: { ...pkce, passwordLogin: value },
        status: 200,
        headers: {},
      });
      const api = createPrivateAccountApi('https://private.example.com/api');
      await expect(api.readSignInMethods()).resolves.toEqual({
        sso: 'code',
        canUsePassword: expected,
      });
    },
  );

  const authorize = 'https://sso.example.com/login/oauth/authorize?client_id=app';
  it.each([
    ['omits it', { status: 200, data: { minClientVersion: '1.7.213' } }],
    ['sends a malformed value', { status: 200, data: { browserSso: 'casdoor' } }],
    ['names another protocol', { status: 200, data: { browserSso: { protocol: 'saml' } } }],
    ['has no version endpoint', { status: 404, data: 'Not Found' }],
    ['redirects', { status: 302, data: '', headers: { location: '/login' } }],
  ])('probes the token sign-in page when the version %s', async (_case, version) => {
    const probe = (status: number, location?: string) => {
      request.mockReset();
      request.mockResolvedValueOnce({ headers: {}, ...version });
      request.mockResolvedValueOnce({ data: '', status, headers: location ? { location } : {} });
    };
    const api = createPrivateAccountApi('https://private.example.com/api');
    for (const [status, location, expected] of [
      [302, authorize, 'token'],
      [302, 'https://private.example.com/maintenance', null],
      [401, undefined, null],
      [404, undefined, null],
    ] as const) {
      probe(status, location);
      await expect(api.readSignInMethods()).resolves.toEqual({
        sso: expected,
        canUsePassword: true,
      });
      expect(request).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ path: '/client/version', redirect: 'manual' }),
      );
      expect(request).toHaveBeenLastCalledWith(
        expect.objectContaining({
          method: 'GET',
          path: '/auth/casdoor',
          query: { client: 'web' },
          credentials: 'omit',
          redirect: 'manual',
        }),
      );
    }
  });

  it('builds the PKCE single sign-on page that returns a code to the app', () => {
    const api = createPrivateAccountApi('https://private.example.com/api');
    const url = new URL(
      api.codeSsoUrl({
        redirectUri: 'cherrystudio://auth/private-callback/state-1',
        state: 'state-1',
        codeChallenge: 'challenge-1',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://private.example.com/api/auth/sso/start');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      redirect_uri: 'cherrystudio://auth/private-callback/state-1',
      state: 'state-1',
      code_challenge: 'challenge-1',
      code_challenge_method: 'S256',
    });
  });

  it('redeems a single sign-on code with its verifier for a refreshable session', async () => {
    request.mockResolvedValue({
      data: {
        access_token: 'access',
        refresh_token: 'refresh',
        server_unique_id: 'server-1',
        user: { id: 42, username: 'Ada' },
      },
      status: 200,
      headers: {},
    });
    const api = createPrivateAccountApi('https://private.example.com/api');
    const input = {
      code: 'code-1',
      state: 'state-1',
      redirectUri: 'cherrystudio://auth/private-callback/state-1',
      codeVerifier: 'verifier-1',
    };
    await expect(api.exchangeSsoCode(input)).resolves.toEqual({
      accessToken: 'access',
      refreshToken: 'refresh',
      serverUniqueId: 'server-1',
      user: { id: '42', username: 'Ada' },
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/auth/sso/exchange',
        body: input,
        credentials: 'omit',
        redirect: 'error',
      }),
    );
  });

  it('builds the single sign-on page that returns its token to the app', () => {
    const api = createPrivateAccountApi('https://private.example.com/api');
    const url = new URL(api.tokenSsoUrl('cherrystudio://auth/private-callback/state-1'));
    expect(url.origin + url.pathname).toBe('https://private.example.com/api/auth/casdoor');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client: 'web',
      redirect_uri: 'cherrystudio://auth/private-callback/state-1',
    });
  });

  it.each<[string, unknown]>([
    ['text_response', '<html>secret</html>'],
    ['invalid_response', null],
    ['missing_access_token', { user: { id: 'secret' } }],
    ['invalid_access_token', { access_token: '', user: { id: 'secret' } }],
    ['invalid_refresh_token', { accessToken: 'secret', refreshToken: 1, user: { id: 1 } }],
    ['invalid_server_id', { access_token: 'secret', server_unique_id: 1, user: { id: 1 } }],
    ['invalid_user', { access_token: 'secret' }],
    ['invalid_user_id', { accessToken: 'secret', user: {} }],
    ['invalid_username', { accessToken: 'secret', user: { id: 1, username: ['secret'] } }],
  ])('rejects %s with only a fixed local diagnostic', async (reasonCode, data) => {
    request.mockResolvedValue({ data, status: 200, headers: {} });
    const api = createPrivateAccountApi('https://private.example.com');
    const writer = jest.fn();
    const dispose = installLogWriter(writer);
    try {
      await expect(api.signIn('Ada', 'secret')).rejects.toMatchObject({
        code: 'response',
        message: 'Account response',
      });
      expect(writer).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'warn',
          operation: 'account.private.exchange',
          phase: 'password',
          reasonCode,
          statusCode: 200,
        }),
      );
      expect(JSON.stringify(writer.mock.calls)).not.toMatch(/secret|Ada|private\.example\.com/);
    } finally {
      dispose();
    }
  });
});
