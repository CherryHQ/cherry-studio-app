import { redirectPrivateSsoSystemPath } from '../nativeIntent';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { scheme: 'cherrystudio-dev' } },
}));

test('routes a private single sign-on callback without its token', () => {
  expect(
    redirectPrivateSsoSystemPath({
      path: 'cherrystudio-dev://auth/private-callback/state-1?token=secret',
    }),
  ).toBe('/auth/private-callback/state-1');
});

test.each([
  'cherrystudio-dev://auth/private-callback/?token=secret',
  'cherrystudio-dev://auth/private-callback/state-1/extra?token=secret',
])('never routes a malformed callback with its token: %s', (path) => {
  expect(redirectPrivateSsoSystemPath({ path })).not.toContain('secret');
});

test.each([
  'cherrystudio-dev://auth/callback?code=1',
  'cherrystudio://auth/private-callback/state-1?token=secret',
  'https://example.com/auth/private-callback/state-1',
])('leaves other links to their own handlers: %s', (path) => {
  expect(redirectPrivateSsoSystemPath({ path })).toBeUndefined();
});
