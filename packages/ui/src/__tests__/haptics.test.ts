import type { HapticsHardwareTier } from '../haptics';

const mockPlatform = { OS: 'ios', Version: 0 };
let mockSystemIntegration: { getHapticsMotorCapability?: () => HapticsHardwareTier };
const mockSelectionAsync = jest.fn(async () => undefined);
const mockImpactAsync = jest.fn(async (_style?: unknown) => undefined);
const mockNotificationAsync = jest.fn(async (_type?: unknown) => undefined);
const mockAndroidHaptics = jest.fn(async (_effect: string) => undefined);

jest.mock('react-native', () => ({ Platform: mockPlatform }));
jest.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) =>
    name === 'SystemIntegration' ? mockSystemIntegration : null,
}));

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: (style: unknown) => mockImpactAsync(style),
  notificationAsync: (type: unknown) => mockNotificationAsync(type),
  performAndroidHapticsAsync: (effect: string) => mockAndroidHaptics(effect),
  selectionAsync: () => mockSelectionAsync(),
}));

describe('haptics', () => {
  let api: typeof import('../haptics');

  beforeEach(() => {
    jest.useFakeTimers();
    mockPlatform.OS = 'ios';
    mockPlatform.Version = 0;
    mockSystemIntegration = {};
    mockSelectionAsync.mockReset().mockResolvedValue(undefined);
    mockImpactAsync.mockReset().mockResolvedValue(undefined);
    mockNotificationAsync.mockReset().mockResolvedValue(undefined);
    mockAndroidHaptics.mockReset().mockResolvedValue(undefined);
    // The controller owns cooldown timestamps even after pending beats are cancelled.
    jest.isolateModules(() => {
      api = jest.requireActual<typeof import('../haptics')>('../haptics');
    });
  });

  afterEach(() => {
    api.cancelHaptics();
    jest.useRealTimers();
  });

  test('preserves backward-compatible semantic intent mapping on iOS Taptic Engine', () => {
    const { getHapticsHardwareTier, haptics, triggerHaptic } = api;
    expect(getHapticsHardwareTier()).toBe('linear');

    haptics.selection();
    haptics.light();
    haptics.medium();
    haptics.success();
    haptics.warning();
    haptics.error();
    triggerHaptic('light');

    expect(mockSelectionAsync).toHaveBeenCalledTimes(1);
    expect(mockImpactAsync).toHaveBeenNthCalledWith(1, 'light');
    expect(mockImpactAsync).toHaveBeenNthCalledWith(2, 'medium');
    expect(mockImpactAsync).toHaveBeenNthCalledWith(3, 'light');
    expect(mockNotificationAsync).toHaveBeenNthCalledWith(1, 'success');
    expect(mockNotificationAsync).toHaveBeenNthCalledWith(2, 'warning');
    expect(mockNotificationAsync).toHaveBeenNthCalledWith(3, 'error');
  });

  test('plays expanded threshold, send, complete double-pulse, and attention triple-pulse on iOS', () => {
    const { haptics } = api;
    haptics.threshold();
    expect(mockImpactAsync).toHaveBeenNthCalledWith(1, 'rigid');

    jest.advanceTimersByTime(100);
    haptics.send();
    expect(mockImpactAsync).toHaveBeenNthCalledWith(2, 'light');

    haptics.complete();
    expect(mockImpactAsync).toHaveBeenNthCalledWith(3, 'light');
    jest.advanceTimersByTime(75);
    expect(mockImpactAsync).toHaveBeenNthCalledWith(4, 'medium');

    haptics.attention();
    expect(mockImpactAsync).toHaveBeenNthCalledWith(5, 'light');
    jest.advanceTimersByTime(65);
    expect(mockImpactAsync).toHaveBeenNthCalledWith(6, 'light');
    jest.advanceTimersByTime(65);
    expect(mockImpactAsync).toHaveBeenNthCalledWith(7, 'medium');
  });

  test.each([
    [30, ['clock-tick', 'virtual-key', 'context-click', 'gesture-start', 'confirm', 'reject']],
    [34, ['segment-tick', 'virtual-key', 'context-click', 'gesture-start', 'confirm', 'reject']],
  ] as const)(
    'uses full crisp effects and multi-beat patterns on Android linear API %i',
    (version, expectedSingle) => {
      const { getHapticsHardwareTier, haptics } = api;
      mockPlatform.OS = 'android';
      mockPlatform.Version = version;
      mockSystemIntegration.getHapticsMotorCapability = () => 'linear';

      expect(getHapticsHardwareTier()).toBe('linear');

      haptics.selection();
      haptics.light();
      haptics.medium();
      jest.advanceTimersByTime(81); // Threshold shares the tap cooldown with medium.
      haptics.threshold();
      haptics.success();
      haptics.warning();
      expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual(expectedSingle);

      mockAndroidHaptics.mockClear();
      jest.advanceTimersByTime(201); // Completion shares its cooldown with success.
      haptics.complete();
      jest.advanceTimersByTime(75);
      expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual([
        'virtual-key',
        'confirm',
      ]);

      mockAndroidHaptics.mockClear();
      haptics.error();
      jest.advanceTimersByTime(110);
      expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual([
        'virtual-key',
        'virtual-key',
        'reject',
      ]);
      expect(mockSelectionAsync).not.toHaveBeenCalled();
      expect(mockImpactAsync).not.toHaveBeenCalled();
      expect(mockNotificationAsync).not.toHaveBeenCalled();
    },
  );

  test('suppresses ticks and collapses multi-beat patterns on Android rotor motors', () => {
    const { getHapticsHardwareTier, haptics } = api;
    mockPlatform.OS = 'android';
    mockPlatform.Version = 34;
    mockSystemIntegration.getHapticsMotorCapability = () => 'rotor';

    expect(getHapticsHardwareTier()).toBe('rotor');

    haptics.selection();
    haptics.selection({ continuous: true });
    haptics.light({ continuous: true });
    expect(mockAndroidHaptics).not.toHaveBeenCalled();

    // Discrete taps respect rotor cooldown to prevent muddy buzz.
    haptics.light();
    haptics.medium();
    expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual(['virtual-key']);

    jest.advanceTimersByTime(150);
    haptics.medium();
    expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual([
      'virtual-key',
      'context-click',
    ]);

    // Multi-beat patterns collapse to single clean pulses with no delayed beats.
    mockAndroidHaptics.mockClear();
    haptics.complete();
    jest.advanceTimersByTime(250);
    expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual(['confirm']);

    mockAndroidHaptics.mockClear();
    haptics.attention();
    jest.advanceTimersByTime(300);
    expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual(['reject']);
  });

  test('degrades conservatively to rotor on older Android clients lacking the native probe', () => {
    const { getHapticsHardwareTier, haptics } = api;
    mockPlatform.OS = 'android';
    mockPlatform.Version = 33;

    expect(getHapticsHardwareTier()).toBe('rotor');

    haptics.selection();
    expect(mockAndroidHaptics).not.toHaveBeenCalled();

    haptics.complete();
    jest.advanceTimersByTime(250);
    expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual(['confirm']);
  });

  test('falls back safely to rotor when the Android native probe throws', () => {
    const { getHapticsHardwareTier, haptics } = api;
    mockPlatform.OS = 'android';
    mockPlatform.Version = 26;
    mockSystemIntegration.getHapticsMotorCapability = () => {
      throw new Error('native probe unavailable');
    };

    expect(getHapticsHardwareTier()).toBe('rotor');

    haptics.complete();
    jest.advanceTimersByTime(250);
    expect(mockAndroidHaptics.mock.calls.map(([effect]) => effect)).toEqual(['context-click']);
  });

  test('cancels in-flight multi-beat rhythms on rapid stop or toggle disablement', () => {
    const { haptics, isHapticsEnabled, setHapticsEnabled } = api;
    haptics.attention();
    expect(mockImpactAsync).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(30);
    haptics.cancel();
    jest.advanceTimersByTime(200);
    expect(mockImpactAsync).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(300);
    haptics.complete();
    expect(mockImpactAsync).toHaveBeenCalledTimes(2);

    setHapticsEnabled(false);
    expect(isHapticsEnabled()).toBe(false);
    jest.advanceTimersByTime(200);
    haptics.send();
    haptics.error();
    expect(mockImpactAsync).toHaveBeenCalledTimes(2);
    expect(mockNotificationAsync).not.toHaveBeenCalled();
  });

  test('no-ops cleanly on web and hardware reporting no vibrator', () => {
    const { getHapticsHardwareTier, haptics } = api;
    mockPlatform.OS = 'web';
    expect(getHapticsHardwareTier()).toBe('none');
    haptics.selection();
    haptics.light();
    haptics.complete();
    haptics.error();
    jest.advanceTimersByTime(300);

    mockPlatform.OS = 'android';
    mockSystemIntegration.getHapticsMotorCapability = () => 'none';
    expect(getHapticsHardwareTier()).toBe('none');
    haptics.send();
    haptics.attention();
    jest.advanceTimersByTime(300);

    expect(mockSelectionAsync).not.toHaveBeenCalled();
    expect(mockImpactAsync).not.toHaveBeenCalled();
    expect(mockNotificationAsync).not.toHaveBeenCalled();
    expect(mockAndroidHaptics).not.toHaveBeenCalled();
  });

  test('swallows rejected promises and synchronous native errors', async () => {
    const { haptics } = api;
    mockSelectionAsync.mockRejectedValueOnce(new Error('unavailable'));
    mockImpactAsync.mockImplementationOnce(() => {
      throw new Error('no vibrator');
    });

    expect(() => haptics.selection()).not.toThrow();
    expect(() => haptics.light()).not.toThrow();

    await Promise.resolve();
  });
});
