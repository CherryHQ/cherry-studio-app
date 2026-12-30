import { isAnalyticsClientId, resolveClientId } from '../analyticsIdentity';

const GENERATED_UUID = '11111111-2222-4333-8444-555555555555';
const RESERVED_UUID = '22222222-2222-4333-8444-555555555555';

jest.mock('expo-crypto', () => ({ randomUUID: () => GENERATED_UUID }));

it('prefers a stored identity over a provisional one', () => {
  const existing = '99999999-8888-4777-8666-555555555555';
  expect(resolveClientId(existing, RESERVED_UUID)).toBe(existing);
});

it('uses only a valid reserved identity when the stored one is missing or invalid', () => {
  expect(resolveClientId('')).toBe(GENERATED_UUID);
  expect(resolveClientId('not-a-uuid', 'invalid')).toBe(GENERATED_UUID);
  expect(resolveClientId('', RESERVED_UUID)).toBe(RESERVED_UUID);
});

it('rejects identities the analytics service cannot use', () => {
  expect(isAnalyticsClientId('99999999-8888-4777-8666-555555555555')).toBe(true);
  expect(isAnalyticsClientId('')).toBe(false);
  expect(isAnalyticsClientId('cherry-studio')).toBe(false);
});
