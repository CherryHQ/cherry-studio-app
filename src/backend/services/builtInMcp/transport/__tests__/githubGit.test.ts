import { createGithubGitConnection } from '../githubGit';

const mockHttp = jest.fn();
const mockGrant = jest.fn();
jest.mock('@/backend/services/http', () => ({
  createHttpClient: ({ baseUrl }: { baseUrl: string }) => ({
    request: (request: unknown) => mockHttp(baseUrl, request),
  }),
  createFetchBridge: () => jest.fn(),
  isHttpError: () => false,
}));
jest.mock('@/backend/data/services/pluginAuthorization', () => ({
  pluginAuthorizationService: { getAuthorizedGrant: (...args: unknown[]) => mockGrant(...args) },
}));
jest.mock('../../plugins/github/githubOauth', () => ({
  ...jest.requireActual('../../plugins/github/githubOauth'),
  getGithubApplication: () => ({
    clientId: 'example',
    clientSecret: 'mock',
    redirectUrl: 'cherrystudio-dev://plugins/github/callback',
  }),
}));

const signal = new AbortController().signal;
const empty = new Uint8Array();
const credentials = { getCredentialGrant: jest.fn() };
const resolveCredential = jest.fn();
const rejectCredential = jest.fn();
const authorizations = {
  get: jest.fn(),
  credentials,
};
const resolveGrant = jest.fn(async () => 'active');
const refs = '/org/game.git/info/refs?service=git-upload-pack';
function github(push = false) {
  return createGithubGitConnection('Org/Game', { read: !push, push }, authorizations, resolveGrant);
}
beforeEach(() => {
  jest.clearAllMocks();
  authorizations.get.mockReturnValue({ resolveCredential, rejectCredential });
  mockGrant.mockResolvedValue({ id: 'active', authMethod: 'personal_token' });
  credentials.getCredentialGrant.mockResolvedValue({
    credential: { version: 1, token: 'fake-pat' },
  });
  mockHttp.mockResolvedValue({
    status: 200,
    headers: { 'content-type': 'application/x-git-upload-pack-advertisement' },
    data: new Uint8Array([0, 255]).buffer,
  });
});
test('limits reads to the selected repository and discards untrusted routing data before reading a grant', async () => {
  const git = github();
  for (const path of [
    refs.replace('org', 'other'),
    refs.replace('game', 'other'),
    refs + '&other=1',
    refs.replace('upload', 'receive'),
    '/org/game/../info/refs?service=git-upload-pack',
    '//other.org/path',
    refs.replace('game', '%67ame'),
  ]) {
    expect((await git.request('GET', path, empty, signal)).status).not.toBe(200);
  }
  expect((await git.request('POST', '/org/game/git-receive-pack', empty, signal)).status).toBe(403);
  expect(mockGrant).not.toHaveBeenCalled();
  expect(mockHttp).not.toHaveBeenCalled();
  const response = await git.request('GET', refs, empty, signal);
  expect(response.body).toEqual(new Uint8Array([0, 255]));
  expect(mockHttp).toHaveBeenCalledWith(
    'https://github.com',
    expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      method: 'GET',
      path: '/Org/Game.git/info/refs',
      query: { service: 'git-upload-pack' },
      headers: {
        Authorization: 'Basic ' + Buffer.from('x-access-token:fake-pat').toString('base64'),
        Accept: '*/*',
      },
    }),
  );
  expect(mockGrant).toHaveBeenCalledWith('github', 'active');
  expect(JSON.stringify(response)).not.toContain('fake-pat');
  mockGrant.mockRejectedValueOnce(new Error('credential removed'));
  await expect(git.request('GET', refs, empty, signal)).rejects.toThrow();
  expect(mockHttp).toHaveBeenCalledTimes(1);
});
test('a push-only connection cannot fetch when the turn did not offer the read tool', async () => {
  const connection = github(true);
  expect((await connection.request('GET', refs, empty, signal)).status).toBe(403);
  expect(mockGrant).not.toHaveBeenCalled();
  expect(mockHttp).not.toHaveBeenCalled();
});

test('a git push uses the current OAuth token, preserves pack bytes and never replays a rejected write', async () => {
  mockGrant.mockResolvedValue({ id: 'active', authMethod: 'github_user' });
  const credential = {
    version: 1,
    application: {
      clientId: 'example',
      clientSecret: 'mock',
      redirectUrl: 'cherrystudio-dev://plugins/github/callback',
    },
    tokens: { accessToken: 'mock-token' },
    account: { id: '13', login: 'user' },
  };
  resolveCredential.mockResolvedValue(credential);
  mockHttp.mockResolvedValue({ status: 401, data: 'private upstream message' });
  const slice = Buffer.from([1, 0, 255, 4]).subarray(1, 3);
  const response = await github(true).request('POST', '/Org/Game/git-receive-pack', slice, signal);
  expect(mockHttp).toHaveBeenCalledTimes(1);
  const request = mockHttp.mock.calls[0][1];
  expect(request.headers).toEqual({
    'Content-Type': 'application/x-git-receive-pack-request',
    Accept: 'application/x-git-receive-pack-result',
    Authorization: 'Basic ' + Buffer.from('x-access-token:mock-token').toString('base64'),
  });
  expect(new Uint8Array(request.body)).toEqual(new Uint8Array([0, 255]));
  expect(resolveGrant).toHaveBeenCalledWith('push_files', signal);
  expect(rejectCredential).toHaveBeenCalledWith('active', credential);
  expect(new TextDecoder().decode(response.body)).not.toMatch(/private|token/);
});
test('stops on a changed binding after credential resolution and filters unrelated responses', async () => {
  resolveGrant.mockResolvedValueOnce('active').mockResolvedValueOnce('other');
  expect((await github().request('GET', refs, empty, signal)).status).toBe(403);
  expect(mockHttp).not.toHaveBeenCalled();
  mockHttp.mockResolvedValue({
    status: 200,
    headers: { 'content-type': 'text/html' },
    data: 'secret',
  });
  expect((await github().request('GET', refs, empty, signal)).status).toBe(502);
  expect(rejectCredential).not.toHaveBeenCalled();
});

test('preserves compressed multi-branch fetch negotiation without trusting guest headers', async () => {
  const data = Uint8Array.of(0x1f, 0x8b, 8, 0);
  await github().request('POST', '/org/game/git-upload-pack', data, signal);
  const request = mockHttp.mock.calls[0][1];
  expect(request.headers['Content-Encoding']).toBe('gzip');
  expect(new Uint8Array(request.body)).toEqual(data);
});
