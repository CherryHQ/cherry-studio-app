import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlurTargetFrame } from '../progressive-blur-target-frame.ios';

let mockSupportsNativeScrollEdgeEffects = true;

jest.mock('../../../../../../../modules/liquid-material', () => {
  const React = jest.requireActual('react');
  return {
    LiquidBackdropHostView: (props: object) => React.createElement('LiquidBackdropHostView', props),
    liquidMaterialCapabilities: {
      get supportsNativeScrollEdgeEffects() {
        return mockSupportsNativeScrollEdgeEffects;
      },
      supportsAndroidGpuMaterial: false,
      supportsAndroidAgsl: false,
    },
  };
});

describe('ProgressiveBlurTargetFrame.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockSupportsNativeScrollEdgeEffects = true;
  });

  it('mounts LiquidBackdropHostView on iOS 26+ with navigationBarTopEdge', () => {
    act(() => {
      renderer = create(
        <ProgressiveBlurTargetFrame
          backdropId="chat"
          className="bg-chat-background"
          navigationBarTopEdge="soft"
          testID="target"
        >
          <Text>Content</Text>
        </ProgressiveBlurTargetFrame>,
      );
    });

    const host = renderer!.root.findByType('LiquidBackdropHostView' as never);
    expect(host.props).toMatchObject({
      backdropId: 'chat',
      navigationBarTopEdge: 'soft',
      testID: 'target',
    });
    expect(renderer!.root.findByType(View).props.className).toBe('flex-1 bg-chat-background');
  });

  it('falls back to a plain View on iOS < 26', () => {
    mockSupportsNativeScrollEdgeEffects = false;

    act(() => {
      renderer = create(
        <ProgressiveBlurTargetFrame backdropId="chat" navigationBarTopEdge="soft" testID="target">
          <Text>Content</Text>
        </ProgressiveBlurTargetFrame>,
      );
    });

    expect(renderer!.root.findAllByType('LiquidBackdropHostView' as never)).toHaveLength(0);
    expect(renderer!.root.findByType(View).props.testID).toBe('target');
  });
});
