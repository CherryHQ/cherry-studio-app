import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlurFrame } from '../progressive-blur-frame.ios';
import type { ProgressiveBlurGradientStops } from '../progressive-blur-frame.types';

let mockSupportsNativeScrollEdgeEffects = true;

jest.mock('../../../../../../../modules/liquid-material', () => ({
  liquidMaterialCapabilities: {
    get supportsNativeScrollEdgeEffects() {
      return mockSupportsNativeScrollEdgeEffects;
    },
    supportsAndroidGpuMaterial: false,
    supportsAndroidAgsl: false,
  },
}));

jest.mock('expo-linear-gradient', () => {
  const { View } = jest.requireActual('react-native');
  return { LinearGradient: (props: object) => <View {...props} /> };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({ backgroundColor: `resolved:${className}` }),
}));

const FALLBACK_STOPS: ProgressiveBlurGradientStops = [
  'bg-chat-background',
  'bg-chat-background/95',
  'bg-chat-background/75',
  'bg-chat-background/45',
  'bg-chat-background/15',
  'bg-chat-background/0',
];

describe('ProgressiveBlurFrame.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockSupportsNativeScrollEdgeEffects = true;
  });

  it('returns null on iOS 26+ so official UIKit UIScrollEdgeEffect owns the blur with zero stacked BlurView', () => {
    mockSupportsNativeScrollEdgeEffects = true;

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
          testID="ios-blur"
          tintOpacity={0.34}
        />,
      );
    });

    expect(renderer!.toJSON()).toBeNull();
  });

  it('renders a clean semantic six-stop LinearGradient fallback on iOS < 26 without synthetic BlurView bands', () => {
    mockSupportsNativeScrollEdgeEffects = false;

    act(() => {
      renderer = create(
        <ProgressiveBlurFrame
          backdropId="chat"
          blurRadius={24}
          edge="top"
          fallbackSurfaceStops={FALLBACK_STOPS}
          maskGradient="unused"
          solidFraction={0.48}
          style={{ height: 48 }}
          surfaceClassName="bg-chat-background"
          testID="ios-blur"
          tintOpacity={0.34}
        />,
      );
    });

    const gradient = renderer!.root.findByType(LinearGradient);
    expect(gradient.props).toMatchObject({
      colors: FALLBACK_STOPS.map((token) => `resolved:${token}`),
      locations: [0, 0.48, 0.61, 0.74, 0.87, 1],
      pointerEvents: 'none',
      testID: 'ios-blur',
    });
    expect(StyleSheet.flatten(gradient.props.style)).toMatchObject({
      height: 48,
      position: 'absolute',
    });
  });
});
