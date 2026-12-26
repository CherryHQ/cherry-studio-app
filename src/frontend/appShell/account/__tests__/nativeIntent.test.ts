import { getLinkingURL } from 'expo-linking';

import { redirectAccountSystemPath } from '../nativeIntent';

jest.mock('expo-linking', () => ({ getLinkingURL: jest.fn() }));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { scheme: 'cherrystudio-dev' } },
}));

test('routes a private single sign-on callback without its token', () => {
  expect(
    redirectAccountSystemPath({
      initial: false,
      path: 'cherrystudio-dev://auth/private-callback/state-1?token=secret',
    }),
  ).toBe('/auth/private-callback/state-1');
});

test.each([
  'cherrystudio-dev://auth/private-callback/?token=secret',
  'cherrystudio-dev://auth/private-callback/state-1/extra?token=secret',
])('never routes a malformed callback with its token: %s', (path) => {
  expect(redirectAccountSystemPath({ path, initial: false })).not.toContain('secret');
});

test.each([
  'cherrystudio-dev://auth/callback?code=1',
  'cherrystudio://auth/private-callback/state-1?token=secret',
  'https://example.com/auth/private-callback/state-1',
])('leaves other links to their own handlers: %s', (path) => {
  expect(redirectAccountSystemPath({ path, initial: false })).toBeUndefined();
});

test.each([
  ['cherrystudio-dev://auth/callback?code=1', undefined],
  [
    'cherrystudio-dev://auth/private-callback/state-1?token=secret',
    '/auth/private-callback/state-1',
  ],
] as const)(
  'ignores only an already consumed Android launch intent after reload: %s',
  (path, target) => {
    jest.mocked(getLinkingURL).mockReturnValueOnce(path);
    expect(redirectAccountSystemPath({ path, initial: true })).toBe(target);
    jest.mocked(getLinkingURL).mockReturnValueOnce(null);
    expect(redirectAccountSystemPath({ path, initial: true })).toBe('/');
    expect(redirectAccountSystemPath({ path, initial: false })).toBe(target);
  },
);

test.each([
  'cherrystudio-dev://oauth/callback?code=other',
  'cherrystudio-dev://auth/callback/extra',
  'cherrystudio://auth/callback?code=wrong-scheme',
])('does not intercept unrelated initial links: %s', (path) => {
  jest.mocked(getLinkingURL).mockClear();
  expect(redirectAccountSystemPath({ path, initial: true })).toBeUndefined();
  expect(getLinkingURL).not.toHaveBeenCalled();
});
