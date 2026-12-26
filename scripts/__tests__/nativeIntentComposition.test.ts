import { redirectSystemPath } from '@/app/+native-intent';

jest.mock('@/frontend/appShell/account/nativeIntent', () => ({
  redirectPrivateSsoSystemPath: jest.fn(),
}));
jest.mock('@/frontend/appShell/cloud/nativeIntent', () => ({
  redirectCloudAmdSystemPath: jest.fn(),
}));
jest.mock('@/frontend/appShell/uuRemote/nativeIntent', () => ({
  redirectSystemPath: jest.fn(),
}));

const intent = { path: 'cherry-studio://example', initial: false };
type Destination = string | null | undefined;
type Redirect = jest.Mock<Destination, [typeof intent]>;

const { redirectPrivateSsoSystemPath } = jest.requireMock<{
  redirectPrivateSsoSystemPath: Redirect;
}>('@/frontend/appShell/account/nativeIntent');
const { redirectCloudAmdSystemPath } = jest.requireMock<{
  redirectCloudAmdSystemPath: Redirect;
}>('@/frontend/appShell/cloud/nativeIntent');
const { redirectSystemPath: redirectUuRemoteSystemPath } = jest.requireMock<{
  redirectSystemPath: Redirect;
}>('@/frontend/appShell/uuRemote/nativeIntent');

test.each([
  {
    label: 'a private SSO destination',
    results: ['/sso', '/cloud', '/uu'],
    expected: '/sso',
    calls: ['sso'],
  },
  {
    label: 'an empty private SSO destination',
    results: ['', '/cloud', '/uu'],
    expected: '',
    calls: ['sso'],
  },
  {
    label: 'a Cloud AMD destination after undefined',
    results: [undefined, '/cloud', '/uu'],
    expected: '/cloud',
    calls: ['sso', 'cloud'],
  },
  {
    label: 'a Cloud AMD destination after null',
    results: [null, '/cloud', '/uu'],
    expected: '/cloud',
    calls: ['sso', 'cloud'],
  },
  {
    label: 'a Cloud AMD null that suppresses navigation',
    results: [undefined, null, '/uu'],
    expected: null,
    calls: ['sso', 'cloud'],
  },
  {
    label: 'a UuRemote destination after two misses',
    results: [undefined, undefined, '/uu'],
    expected: '/uu',
    calls: ['sso', 'cloud', 'uu'],
  },
  {
    label: 'a UuRemote null that suppresses navigation',
    results: [undefined, undefined, null],
    expected: null,
    calls: ['sso', 'cloud', 'uu'],
  },
])('routes a native intent with $label', ({ results, expected, calls }) => {
  const callsInOrder: string[] = [];
  const redirects = [
    ['sso', redirectPrivateSsoSystemPath],
    ['cloud', redirectCloudAmdSystemPath],
    ['uu', redirectUuRemoteSystemPath],
  ] as const;
  for (const [index, [name, redirect]] of redirects.entries()) {
    redirect.mockImplementation((receivedIntent) => {
      expect(receivedIntent).toBe(intent);
      callsInOrder.push(name);
      return results[index];
    });
  }

  expect(redirectSystemPath(intent)).toBe(expected);
  expect(callsInOrder).toEqual(calls);
});
