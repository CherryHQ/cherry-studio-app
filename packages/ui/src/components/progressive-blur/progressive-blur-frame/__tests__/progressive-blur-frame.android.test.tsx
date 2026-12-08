import MaskedView from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { createRef } from 'react';
import { Platform, StyleSheet, View, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import { ProgressiveBlurFrame } from '../progressive-blur-frame.android';

jest.mock('@react-native-masked-view/masked-view', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  function MockMaskedView(props: object) {
    return React.createElement(MockView, props);
  }

  return { __esModule: true, default: MockMaskedView };
});

jest.mock('expo-blur', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  function MockBlurView(props: object) {
    return React.createElement(MockView, props);
  }

  return { BlurView: MockBlurView };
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

describe('ProgressiveBlurFrame.android', () => {
  const originalOs = Platform.OS;
  let androidVersion: number;
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    Platform.OS = 'android';
    androidVersion = 31;
    jest.spyOn(Platform, 'Version', 'get').mockImplementation(() => androidVersion);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    Platform.OS = originalOs;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('renders a single BlurView inside MaskedView with the directional gradient mask', () => {
    const blurTarget = createRef<ViewInstance>();
    const maskGradient = 'linear-gradient(to bottom, transparent 0%, black 38%, black 100%)';

    act(() => {
      renderer = create(
        <ProgressiveBlurFrame
          androidBlurReductionFactor={2}
          androidIntensity={24}
          blurTarget={blurTarget}
          edge="bottom"
          iosBands={[]}
          maskGradient={maskGradient}
          testID="progressive-blur"
          tint="systemUltraThinMaterialDark"
        />,
      );
    });

    const maskedViews = renderer!.root.findAllByType(MaskedView);
    expect(maskedViews).toHaveLength(1);
    const maskedView = maskedViews[0]!;
    expect(maskedView.props.pointerEvents).toBe('none');
    expect(maskedView.props.testID).toBe('progressive-blur');
    expect(maskedView.props.maskElement.type).toBe(View);
    expect(StyleSheet.flatten(maskedView.props.maskElement.props.style)).toMatchObject({
      experimental_backgroundImage: maskGradient,
    });

    const blurViews = maskedView.findAllByType(BlurView);
    expect(blurViews).toHaveLength(1);
    expect(blurViews[0]!.props).toMatchObject({
      blurMethod: 'dimezisBlurViewSdk31Plus',
      blurReductionFactor: 2,
      blurTarget,
      intensity: 24,
      tint: 'systemUltraThinMaterialDark',
    });
    expect(renderer!.root.findAllByType(LinearGradient)).toHaveLength(0);
    expect(useResolveClassNames).not.toHaveBeenCalled();
  });

  it.each([
    {
      version: 30,
      hasTarget: true,
      edge: 'top',
      locations: [0, 0.62, 1],
      colors: ['bg-background', 'bg-background', 'bg-background/0'],
    },
    {
      version: 31,
      hasTarget: false,
      edge: 'bottom',
      locations: [0, 0.38, 1],
      colors: ['bg-background/0', 'bg-background', 'bg-background'],
    },
  ] as const)(
    'uses a gradient fallback on API $version with target=$hasTarget',
    ({ colors, edge, hasTarget, locations, version }) => {
      androidVersion = version;

      act(() => {
        renderer = create(
          <ProgressiveBlurFrame
            androidBlurReductionFactor={2}
            androidIntensity={24}
            blurTarget={hasTarget ? createRef<ViewInstance>() : undefined}
            edge={edge}
            iosBands={[]}
            maskGradient="unused"
            style={{ height: 32 }}
            testID="progressive-blur"
            tint="systemUltraThinMaterialLight"
          />,
        );
      });

      expect(renderer!.root.findAllByType(BlurView)).toHaveLength(0);
      expect(renderer!.root.findAllByType(MaskedView)).toHaveLength(0);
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
