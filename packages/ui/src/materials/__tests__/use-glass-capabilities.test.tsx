import { type GlassCapabilities, useGlassCapabilities } from '@cherrystudio/ui/materials';
import { AccessibilityInfo } from 'react-native';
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
  let originalIsReduceTransparencyEnabled: typeof AccessibilityInfo.isReduceTransparencyEnabled;
  let originalAddEventListener: typeof AccessibilityInfo.addEventListener;

  beforeEach(() => {
    mockSupportsAndroidGpuMaterial = false;
    mockLiquidGlass = false;
    originalIsReduceTransparencyEnabled = AccessibilityInfo.isReduceTransparencyEnabled;
    originalAddEventListener = AccessibilityInfo.addEventListener;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    AccessibilityInfo.isReduceTransparencyEnabled = originalIsReduceTransparencyEnabled;
    AccessibilityInfo.addEventListener = originalAddEventListener;
    jest.clearAllMocks();
  });

  it('reports live platform capabilities and updates on reduceTransparencyChanged events', async () => {
    mockSupportsAndroidGpuMaterial = true;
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
      reducedTransparency: false,
      supportsAndroidGpuMaterial: true,
      supportsLiquidGlass: true,
    });

    await act(async () => {
      changeHandler?.(true);
      await Promise.resolve();
    });

    expect(latest).toEqual({
      reducedTransparency: true,
      supportsAndroidGpuMaterial: true,
      supportsLiquidGlass: true,
    });
  });
});
