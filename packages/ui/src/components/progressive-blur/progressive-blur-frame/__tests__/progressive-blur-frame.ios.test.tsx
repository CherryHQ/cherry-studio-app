import MaskedView from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { createRef } from 'react';
import { StyleSheet, type ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlurFrame } from '../progressive-blur-frame.ios';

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

describe('ProgressiveBlurFrame.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it.each([
    ['top', 'top'],
    ['bottom', 'bottom'],
  ] as const)(
    'renders stacked BlurView bands anchored to %s without MaskedView',
    (edge, anchor) => {
      const blurTarget = createRef<ViewInstance>();
      const bands = [
        { ratio: 1, intensity: 1 },
        { ratio: 0.72, intensity: 3 },
        { ratio: 0.46, intensity: 6 },
        { ratio: 0.22, intensity: 9 },
      ] as const;

      act(() => {
        renderer = create(
          <ProgressiveBlurFrame
            androidBlurReductionFactor={2}
            androidIntensity={24}
            blurTarget={blurTarget}
            edge={edge}
            iosBands={bands}
            maskGradient="linear-gradient(to bottom, black 0%, black 62%, transparent 100%)"
            tint="systemUltraThinMaterialLight"
          />,
        );
      });

      expect(renderer!.root.findAllByType(MaskedView)).toHaveLength(0);

      const blurViews = renderer!.root.findAllByType(BlurView);
      expect(blurViews).toHaveLength(4);
      expect(blurViews.map((node) => node.props.intensity)).toEqual([1, 3, 6, 9]);
      expect(blurViews.map((node) => StyleSheet.flatten(node.props.style))).toEqual([
        { [anchor]: 0, height: '100%', left: 0, position: 'absolute', right: 0 },
        { [anchor]: 0, height: '72%', left: 0, position: 'absolute', right: 0 },
        { [anchor]: 0, height: '46%', left: 0, position: 'absolute', right: 0 },
        { [anchor]: 0, height: '22%', left: 0, position: 'absolute', right: 0 },
      ]);
      for (const node of blurViews) {
        expect(node.props.tint).toBe('systemUltraThinMaterialLight');
        expect(node.props.blurTarget).toBeUndefined();
        expect(node.props.blurMethod).toBeUndefined();
      }
    },
  );
});
