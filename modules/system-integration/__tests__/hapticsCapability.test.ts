import { requireOptionalNativeModule } from 'expo';

import { getNativeHapticsMotorTier } from '../haptics';

jest.mock('expo', () => ({
  requireOptionalNativeModule: jest.fn(),
}));

describe('getNativeHapticsMotorTier', () => {
  beforeEach(() => {
    jest.mocked(requireOptionalNativeModule).mockReset();
  });

  test.each(['linear', 'rotor', 'none'] as const)(
    'returns %s when SystemIntegration reports it',
    (tier) => {
      jest.mocked(requireOptionalNativeModule).mockReturnValue({
        getHapticsMotorCapability: jest.fn(() => tier),
      });

      expect(getNativeHapticsMotorTier()).toBe(tier);
      expect(requireOptionalNativeModule).toHaveBeenCalledWith('SystemIntegration');
    },
  );

  test('returns null when SystemIntegration module is unavailable', () => {
    jest.mocked(requireOptionalNativeModule).mockReturnValue(null);

    expect(getNativeHapticsMotorTier()).toBeNull();
  });

  test('returns null on older dev clients that lack getHapticsMotorCapability', () => {
    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      claimNextEntry: jest.fn(),
    });

    expect(getNativeHapticsMotorTier()).toBeNull();
  });

  test('returns null on unknown return values or native exceptions', () => {
    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      getHapticsMotorCapability: jest.fn(() => 'unknown-motor'),
    });
    expect(getNativeHapticsMotorTier()).toBeNull();

    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      getHapticsMotorCapability: jest.fn(() => {
        throw new Error('binder failure');
      }),
    });
    expect(getNativeHapticsMotorTier()).toBeNull();
  });
});
