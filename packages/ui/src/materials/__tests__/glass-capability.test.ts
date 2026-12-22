import { isLiquidGlassAvailable, supportsLiquidGlass } from '@cherrystudio/ui/materials';
import { isGlassEffectAPIAvailable } from 'expo-glass-effect';

jest.mock('expo-glass-effect', () => ({
  isGlassEffectAPIAvailable: jest.fn(),
  isLiquidGlassAvailable: jest.fn(),
}));

it.each([
  [false, false, false],
  [false, true, false],
  [true, false, false],
  [true, true, true],
])('requires both system glass (%p) and the effect API (%p)', (system, api, supported) => {
  jest.mocked(isLiquidGlassAvailable).mockReturnValue(system);
  jest.mocked(isGlassEffectAPIAvailable).mockReturnValue(api);
  expect(supportsLiquidGlass()).toBe(supported);
});
