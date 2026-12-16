import { type GlassCapabilities, useGlassCapabilities } from '@cherrystudio/ui/materials';
import { AccessibilityInfo, Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let mockSupportsAndroidGpuMaterial = false;
let mockLiquidGlass = false;

jest.mock('../../../../../modules/liquid-material', () => ({
  liquidMaterialCapabilities: {
    supportsNativeScrollEdgeEffects: false,
    get supportsAndroidGpuMaterial() {
      return mockSupportsAndroidGpuMaterial;
    },
    supportsAndroidAgsl: false,
  },
}));

jest.mock('expo-glass-effect', () => ({
  isGlassEffectAPIAvailable: () => true,
  isLiquidGlassAvailable: () => mockLiquidGlass,
}));

function CapabilityProbe({ onRead }: { onRead: (value: GlassCapabilities) => void }) {
  onRead(useGlassCapabilities());
  return null;
}

describe('useGlassCapabilities', () => {
  let renderer: ReactTestRenderer | undefined;
  let originalPlatformOS: typeof Platform.OS;
  let originalIsReduceTransparencyEnabled: typeof AccessibilityInfo.isReduceTransparencyEnabled;
  let originalAddEventListener: typeof AccessibilityInfo.addEventListener;

  beforeEach(() => {
    mockSupportsAndroidGpuMaterial = false;
    mockLiquidGlass = false;
    originalPlatformOS = Platform.OS;
    originalIsReduceTransparencyEnabled = AccessibilityInfo.isReduceTransparencyEnabled;
    originalAddEventListener = AccessibilityInfo.addEventListener;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    Platform.OS = originalPlatformOS;
    AccessibilityInfo.isReduceTransparencyEnabled = originalIsReduceTransparencyEnabled;
    AccessibilityInfo.addEventListener = originalAddEventListener;
    jest.clearAllMocks();
  });

  it('subscribes on iOS, updates reducedTransparency, and computes canUseGlassMaterial', async () => {
    Platform.OS = 'ios';
    mockLiquidGlass = true;

    let changeHandler: ((enabled: boolean) => void) | undefined;
    AccessibilityInfo.isReduceTransparencyEnabled = jest.fn(async () => false);
    AccessibilityInfo.addEventListener = jest.fn(((
      eventName: string,
      handler: (enabled: boolean) => void,
    ) => {
      if (eventName === 'reduceTransparencyChanged') {
        changeHandler = handler;
      }
      return { remove: jest.fn() };
    }) as unknown as typeof AccessibilityInfo.addEventListener);

    let latest: GlassCapabilities | undefined;
    await act(async () => {
      renderer = create(
        <CapabilityProbe
          onRead={(value) => {
            latest = value;
          }}
        />,
      );
      await Promise.resolve();
    });

    expect(latest).toEqual({
      canUseGlassMaterial: true,
      reducedTransparency: false,
      supportsAndroidGpuMaterial: false,
      supportsLiquidGlass: true,
    });

    await act(async () => {
      changeHandler?.(true);
      await Promise.resolve();
    });

    expect(latest).toEqual({
      canUseGlassMaterial: false,
      reducedTransparency: true,
      supportsAndroidGpuMaterial: false,
      supportsLiquidGlass: true,
    });
  });

  it('skips iOS-only AccessibilityInfo reduce transparency calls on Android', async () => {
    Platform.OS = 'android';
    mockSupportsAndroidGpuMaterial = true;

    const isReduceTransparencyEnabled = jest.fn(async () => true);
    const addEventListener = jest.fn(() => ({ remove: jest.fn() }));
    AccessibilityInfo.isReduceTransparencyEnabled = isReduceTransparencyEnabled;
    AccessibilityInfo.addEventListener =
      addEventListener as unknown as typeof AccessibilityInfo.addEventListener;

    let latest: GlassCapabilities | undefined;
    await act(async () => {
      renderer = create(
        <CapabilityProbe
          onRead={(value) => {
            latest = value;
          }}
        />,
      );
      await Promise.resolve();
    });

    expect(isReduceTransparencyEnabled).not.toHaveBeenCalled();
    expect(addEventListener).not.toHaveBeenCalled();
    expect(latest).toEqual({
      canUseGlassMaterial: true,
      reducedTransparency: false,
      supportsAndroidGpuMaterial: true,
      supportsLiquidGlass: false,
    });
  });
});
