import { HttpError } from '@/backend/services/http/HttpError';

import { openAiOidcAccountDefinition } from '../openAiOidc';

const mockRequest = jest.fn();
jest.mock('@/backend/services/http', () => ({
  createHttpClient: ({ baseUrl }: { baseUrl: string }) => ({
    request: (request: unknown) => mockRequest(baseUrl, request),
  }),
  isHttpError: (error: unknown) =>
    error instanceof jest.requireActual('@/backend/services/http/HttpError').HttpError,
}));
jest.mock('@/backend/utils/oauth', () => ({
  createPkceChallenge: async () => ({ verifier: 'verifier', challenge: 'challenge' }),
  nativeCallbackUrl: (path: string) => `cherrystudio-dev://${path}`,
  randomOauthValue: () => 'state',
}));

const issuer = 'https://auth.home.test/realms/homelab';
const oidc = { issuer, clientId: 'cherry-studio' };
const document = {
  issuer,
  authorization_endpoint: `${issuer}/auth`,
  token_endpoint: `${issuer}/token`,
};
const { signal } = new AbortController();
const connect = (settings = oidc) =>
  openAiOidcAccountDefinition.connect({ oidc: settings, baseUrls: {} }, signal);

beforeEach(() => {
  mockRequest.mockReset().mockResolvedValue({ data: document });
});

it('signs in with the discovered endpoints, the user client and this build callback', async () => {
  const { application, oauth } = await connect({ ...oidc, issuer: `${issuer}/` });
  expect(mockRequest).toHaveBeenCalledWith(
    'https://auth.home.test',
    expect.objectContaining({
      path: '/realms/homelab/.well-known/openid-configuration',
      redirect: 'error',
    }),
  );
  const url = new URL((await oauth.challenge(application)).authorizationUrl);
  expect(url.href.startsWith(`${issuer}/auth?`)).toBe(true);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    client_id: 'cherry-studio',
    redirect_uri: 'cherrystudio-dev://oauth/callback',
    scope: 'openid profile email offline_access',
  });
});

it.each([
  ['another issuer', { ...document, issuer: 'https://attacker.test' }],
  ['no discovery document', '<html></html>'],
])('refuses %s', async (_case, data) => {
  mockRequest.mockResolvedValue({ data });
  await expect(connect()).rejects.toMatchObject({ reason: 'discovery' });
});

it('refuses endpoints without TLS', async () => {
  mockRequest.mockResolvedValue({
    data: { ...document, token_endpoint: 'http://auth.home.test/token' },
  });
  await expect(connect()).rejects.toMatchObject({ reason: 'configuration' });
});

it('blames the address for a missing document and the network for an outage', async () => {
  mockRequest.mockRejectedValueOnce(new HttpError('missing', { kind: 'http', status: 404 }));
  await expect(connect()).rejects.toMatchObject({ reason: 'discovery' });
  const outage = new HttpError('down', { kind: 'http', status: 503 });
  mockRequest.mockRejectedValueOnce(outage);
  await expect(connect()).rejects.toBe(outage);
});

it.each(['http://auth.home.test', 'https://user:pass@auth.home.test', 'not a url'])(
  'never contacts the unusable issuer %s',
  async (value) => {
    await expect(connect({ ...oidc, issuer: value })).rejects.toMatchObject({
      reason: 'configuration',
    });
    expect(mockRequest).not.toHaveBeenCalled();
  },
);

it('ties a grant to the gateway, issuer, client and scopes it was issued for', async () => {
  const baseUrls = { 'openai-chat-completions': 'https://gateway.home.test' };
  const { binding } = await openAiOidcAccountDefinition.connect({ oidc, baseUrls }, signal);
  const isCurrent = (settings?: typeof oidc & { scope?: string }, urls = baseUrls) =>
    openAiOidcAccountDefinition.isCurrent(binding, { oidc: settings, baseUrls: urls });
  expect(isCurrent(oidc)).toBe(true);
  expect(isCurrent({ ...oidc, scope: '' })).toBe(true);
  expect(isCurrent(oidc, { 'openai-chat-completions': 'https://other.test' })).toBe(false);
  expect(isCurrent({ ...oidc, issuer: 'https://other.test' })).toBe(false);
  expect(isCurrent({ ...oidc, clientId: 'other' })).toBe(false);
  expect(isCurrent({ ...oidc, scope: 'openid' })).toBe(false);
  expect(isCurrent()).toBe(false);
  expect(openAiOidcAccountDefinition.isCurrent(undefined, { oidc, baseUrls })).toBe(false);
});

it('names the account from the token and tolerates opaque tokens', async () => {
  const claims = Buffer.from(JSON.stringify({ name: 'Zoë', email: 'z@home.test' })).toString(
    'base64url',
  );
  await expect(openAiOidcAccountDefinition.getProfile(`h.${claims}.s`)).resolves.toEqual({
    displayName: 'Zoë',
    email: 'z@home.test',
  });
  await expect(openAiOidcAccountDefinition.getProfile('opaque')).resolves.toEqual({
    displayName: null,
    email: null,
  });
});
