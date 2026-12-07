import { createHttpClient, type HttpResponse } from '@/backend/services/http';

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

  const authorize = 'https://sso.example.com/login/oauth/authorize?client_id=app';
  it.each([
    [302, authorize, true],
    [302, 'https://private.example.com/maintenance', false],
    [401, undefined, false],
    [404, undefined, false],
  ])('reads single sign-on from a %i to %s', async (status, location, expected) => {
    request.mockResolvedValue({ data: '', status, headers: location ? { location } : {} });
    const api = createPrivateAccountApi('https://private.example.com/api');
    await expect(api.supportsSso()).resolves.toBe(expected);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/auth/casdoor',
        query: { client: 'web' },
        credentials: 'omit',
        redirect: 'manual',
      }),
    );
  });

  it('builds the single sign-on page that returns its token to the app', () => {
    const api = createPrivateAccountApi('https://private.example.com/api');
    const url = new URL(api.ssoUrl('cherrystudio://auth/private-callback/state-1'));
    expect(url.origin + url.pathname).toBe('https://private.example.com/api/auth/casdoor');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client: 'web',
      redirect_uri: 'cherrystudio://auth/private-callback/state-1',
    });
  });

  it('rejects malformed authentication responses without exposing their content', async () => {
    request.mockResolvedValue({
      data: { accessToken: 'secret', user: {} },
      status: 200,
      headers: {},
    });
    const api = createPrivateAccountApi('https://private.example.com');
    await expect(api.signIn('Ada', 'secret')).rejects.toMatchObject({
      code: 'response',
      message: 'Account response',
    });
  });
});
