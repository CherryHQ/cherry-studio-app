import type { ReactNode } from 'react';
import { ScrollView, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ScrollShadow } from '../scroll-shadow';

jest.mock('../../../materials/edge-scrim', () => ({
  EdgeScrim: ({ children, ...props }: { children?: ReactNode }) =>
    jest.requireActual('react').createElement('EdgeScrim', props, children),
}));

describe('ScrollShadow', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('tracks scroll overflow metrics automatically and renders top and bottom scrims', () => {
    act(() => {
      renderer = create(
        <ScrollShadow color="#ffffff" size={32} testID="scroll-shadow">
          <ScrollView>
            <Text>Content</Text>
          </ScrollView>
        </ScrollShadow>,
      );
    });

    expect(renderer!.root.findAllByType('EdgeScrim' as never)).toHaveLength(0);

    const scrollView = renderer!.root.findByType(ScrollView);
    act(() => {
      scrollView.props.onLayout({ nativeEvent: { layout: { height: 200 } } });
      scrollView.props.onContentSizeChange(320, 500);
    });

    let scrims = renderer!.root.findAllByType('EdgeScrim' as never);
    expect(scrims).toHaveLength(1);
    expect(scrims[0]?.props.direction).toBe('bottom-to-top');

    act(() => {
      scrollView.props.onScroll({
        nativeEvent: {
          contentOffset: { y: 80 },
          contentSize: { height: 500 },
          layoutMeasurement: { height: 200 },
        },
      });
    });

    scrims = renderer!.root.findAllByType('EdgeScrim' as never);
    expect(scrims.map((node) => node.props.direction)).toEqual(['top-to-bottom', 'bottom-to-top']);

    act(() => {
      scrollView.props.onScroll({
        nativeEvent: {
          contentOffset: { y: 300 },
          contentSize: { height: 500 },
          layoutMeasurement: { height: 200 },
        },
      });
    });

    scrims = renderer!.root.findAllByType('EdgeScrim' as never);
    expect(scrims.map((node) => node.props.direction)).toEqual(['top-to-bottom']);
  });

  test('respects explicit visibility and isEnabled=false', () => {
    act(() => {
      renderer = create(
        <ScrollShadow isEnabled={false} visibility="both">
          <ScrollView />
        </ScrollShadow>,
      );
    });

    expect(renderer!.root.findAllByType('EdgeScrim' as never)).toHaveLength(0);

    act(() => {
      renderer!.update(
        <ScrollShadow isEnabled visibility="top">
          <ScrollView />
        </ScrollShadow>,
      );
    });

    const scrims = renderer!.root.findAllByType('EdgeScrim' as never);
    expect(scrims.map((node) => node.props.direction)).toEqual(['top-to-bottom']);
  });
});
