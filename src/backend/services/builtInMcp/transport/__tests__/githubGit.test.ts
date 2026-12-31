import { createGithubGitConnection } from '../githubGit';

const mockGrant = jest.fn();
jest.mock('@/backend/services/http', () => ({
  createHttpClient: jest.fn(),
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
});
async function open(git = github(), method: 'GET' | 'POST' = 'GET', path = refs, prefix = empty) {
  const result = await git.request(method, path, prefix, signal);
  if (!('verify' in result)) throw new Error('Expected stream');
  return result;
}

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
    expect(await git.request('GET', path, empty, signal)).toMatchObject({
      status: expect.any(Number),
    });
  }
  expect(await git.request('POST', '/org/game/git-receive-pack', empty, signal)).toMatchObject({
    status: 403,
  });
  expect(mockGrant).not.toHaveBeenCalled();
  const stream = await open(git);
  expect(stream.url).toBe('https://github.com/Org/Game.git/info/refs?service=git-upload-pack');
  expect(stream.headers).toEqual({
    Authorization: 'Basic ' + Buffer.from('x-access-token:fake-pat').toString('base64'),
    Accept: '*/*',
  });
  const response = await stream.verify(
    200,
    'application/x-git-upload-pack-advertisement; charset=binary',
  );
  expect(response.status).toBe(200);
  expect(mockGrant).toHaveBeenCalledWith('github', 'active');
  expect(JSON.stringify(response)).not.toContain('fake-pat');
  mockGrant.mockRejectedValueOnce(new Error('credential removed'));
  await expect(git.request('GET', refs, empty, signal)).resolves.toMatchObject({ status: 403 });
});
test('a push-only connection cannot fetch when the turn did not offer the read tool', async () => {
  expect(await github(true).request('GET', refs, empty, signal)).toMatchObject({ status: 403 });
  expect(mockGrant).not.toHaveBeenCalled();
});

test('a git push uses the current OAuth token and never replays a rejected write', async () => {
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
  const request = await open(
    github(true),
    'POST',
    '/Org/Game/git-receive-pack',
    Uint8Array.of(0, 255),
  );
  expect(request.url).toBe('https://github.com/Org/Game.git/git-receive-pack');
  const response = await request.verify(401, 'private upstream message');
  expect(response.status).toBe(401);
  expect(resolveCredential).toHaveBeenCalledTimes(1);
  expect(request.headers).toEqual({
    'Content-Type': 'application/x-git-receive-pack-request',
    Accept: 'application/x-git-receive-pack-result',
    Authorization: 'Basic ' + Buffer.from('x-access-token:mock-token').toString('base64'),
  });
  expect(resolveGrant).toHaveBeenCalledWith('push_files', signal);
  expect(rejectCredential).toHaveBeenCalledWith('active', credential);
  expect(new TextDecoder().decode(response.body)).not.toMatch(/private|token/);
});
test('stops on a changed binding after credential resolution and filters unrelated responses', async () => {
  resolveGrant.mockResolvedValueOnce('active').mockResolvedValueOnce('other');
  expect(await github().request('GET', refs, empty, signal)).toMatchObject({ status: 403 });
  const stream = await open();
  expect((await stream.verify(200, 'text/html')).status).toBe(502);
  resolveGrant.mockResolvedValueOnce('other');
  expect((await stream.verify(200, 'application/x-git-upload-pack-advertisement')).status).toBe(
    403,
  );
  expect(rejectCredential).not.toHaveBeenCalled();
});

test('preserves compressed multi-branch fetch negotiation without trusting guest headers', async () => {
  const request = await open(
    github(),
    'POST',
    '/org/game/git-upload-pack',
    Uint8Array.of(0x1f, 0x8b),
  );
  expect(request.headers['Content-Encoding']).toBe('gzip');
});

test.each([
  [-1, 504, 'timed out'],
  [0, 503, 'interrupted'],
  [302, 403, 'redirect refused'],
  [429, 429, 'HTTP 429'],
  [502, 502, 'HTTP 502'],
  [200, 502, 'content type'],
] as const)(
  'reports Git failure %i without upstream details or replay',
  async (status, expected, reason) => {
    const stream = await open(github(true), 'POST', '/Org/Game/git-receive-pack');
    const result = await stream.verify(status, 'secret');
    expect(result.status).toBe(expected);
    const message = new TextDecoder().decode(result.body);
    expect(message).toContain(reason);
    expect(message).toContain('Check the remote branch');
    expect(message).not.toContain('secret');
    expect(credentials.getCredentialGrant).toHaveBeenCalledTimes(1);
  },
);
