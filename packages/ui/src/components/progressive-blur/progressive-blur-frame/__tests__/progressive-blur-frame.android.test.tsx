import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlurFrame } from '../progressive-blur-frame.android';
import type { ProgressiveBlurGradientStops } from '../progressive-blur-frame.types';

let mockSupportsAndroidGpuMaterial = true;

jest.mock('../../../../../../../modules/liquid-material', () => {
  const React = jest.requireActual('react');
  return {
    LiquidEdgeBlurView: (props: object) => React.createElement('LiquidEdgeBlurView', props),
    liquidMaterialCapabilities: {
      supportsNativeScrollEdgeEffects: false,
      get supportsAndroidGpuMaterial() {
        return mockSupportsAndroidGpuMaterial;
      },
      get supportsAndroidAgsl() {
        return mockSupportsAndroidGpuMaterial;
      },
    },
  };
});

jest.mock('expo-linear-gradient', () => {
  const { View } = jest.requireActual('react-native');
  return { LinearGradient: (props: object) => <View {...props} /> };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn((className: string) => ({
    backgroundColor: `resolved:${className}`,
  })),
}));

const FALLBACK_STOPS: ProgressiveBlurGradientStops = [
  'bg-sidebar',
  'bg-sidebar/95',
  'bg-sidebar/75',
  'bg-sidebar/45',
  'bg-sidebar/15',
  'bg-sidebar/0',
];

describe('ProgressiveBlurFrame.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockSupportsAndroidGpuMaterial = true;
    jest.clearAllMocks();
  });

  it('renders GPU LiquidEdgeBlurView when backdropId and Android GPU material are available', () => {
    act(() => {
      renderer = create(
        <ProgressiveBlurFrame
          backdropId="chat"
          blurRadius={24}
          edge="top"
          fallbackSurfaceStops={FALLBACK_STOPS}
          maskGradient="unused"
          solidFraction={0.48}
          surfaceClassName="bg-chat-background"
          testID="progressive-blur"
          tintOpacity={0.34}
        />,
      );
    });

    expect(renderer!.root.findAllByType(LinearGradient)).toHaveLength(0);
    const nativeBlur = renderer!.root.findByType('LiquidEdgeBlurView' as never);
    expect(nativeBlur.props).toMatchObject({
      backdropId: 'chat',
      blurRadius: 24,
      edge: 'top',
      solidFraction: 0.48,
      testID: 'progressive-blur',
      tintColor: 'resolved:bg-chat-background',
      tintOpacity: 0.34,
    });
  });

  it.each([
    {
      gpuSupported: false,
      backdropId: 'chat',
      edge: 'top',
      locations: [0, 0.48, 0.61, 0.74, 0.87, 1],
      colors: FALLBACK_STOPS,
    },
    {
      gpuSupported: true,
      backdropId: undefined,
      edge: 'bottom',
      locations: [0, 0.13, 0.26, 0.39, 0.52, 1],
      colors: [...FALLBACK_STOPS].toReversed(),
    },
  ] as const)(
    'degrades cleanly to six-stop surface gradient when gpu=$gpuSupported backdropId=$backdropId',
    ({ backdropId, colors, edge, gpuSupported, locations }) => {
      mockSupportsAndroidGpuMaterial = gpuSupported;

      act(() => {
        renderer = create(
          <ProgressiveBlurFrame
            backdropId={backdropId}
            blurRadius={24}
            edge={edge}
            fallbackSurfaceStops={FALLBACK_STOPS}
            maskGradient="unused"
            solidFraction={0.48}
            style={{ height: 32 }}
            surfaceClassName="bg-sidebar"
            testID="progressive-blur"
            tintOpacity={0.34}
          />,
        );
      });

      expect(renderer!.root.findAllByType('LiquidEdgeBlurView' as never)).toHaveLength(0);
      const gradient = renderer!.root.findByType(LinearGradient);
      expect(gradient.props).toMatchObject({
        colors: colors.map((token) => `resolved:${token}`),
        locations,
        pointerEvents: 'none',
        testID: 'progressive-blur',
      });
      expect(StyleSheet.flatten(gradient.props.style)).toMatchObject({
        height: 32,
        position: 'absolute',
      });
    },
  );
});
