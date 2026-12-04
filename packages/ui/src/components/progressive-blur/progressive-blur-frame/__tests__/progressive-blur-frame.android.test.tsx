import MaskedView from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { createRef } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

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

describe('ProgressiveBlurFrame.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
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
  });
});
