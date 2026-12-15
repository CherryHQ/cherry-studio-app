import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlurTargetFrame } from '../progressive-blur-target-frame.android';

let mockSupportsAndroidGpuMaterial = true;

jest.mock('../../../../../../../modules/liquid-material', () => {
  const React = jest.requireActual('react');
  return {
    LiquidBackdropHostView: (props: object) => React.createElement('LiquidBackdropHostView', props),
    liquidMaterialCapabilities: {
      supportsNativeScrollEdgeEffects: false,
      get supportsAndroidGpuMaterial() {
        return mockSupportsAndroidGpuMaterial;
      },
      supportsAndroidAgsl: false,
    },
  };
});

describe('ProgressiveBlurTargetFrame.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockSupportsAndroidGpuMaterial = true;
  });

  it('mounts LiquidBackdropHostView on Android API 31+ when backdropId is provided', () => {
    act(() => {
      renderer = create(
        <ProgressiveBlurTargetFrame
          backdropId="chat"
          className="bg-chat-background"
          testID="target"
        >
          <Text>Content</Text>
        </ProgressiveBlurTargetFrame>,
      );
    });

    const host = renderer!.root.findByType('LiquidBackdropHostView' as never);
    expect(host.props).toMatchObject({
      backdropId: 'chat',
      testID: 'target',
    });
    expect(renderer!.root.findByType(View).props.className).toBe('flex-1 bg-chat-background');
  });

  it('falls back to a plain View on Android API < 31 or when backdropId is omitted', () => {
    mockSupportsAndroidGpuMaterial = false;

    act(() => {
      renderer = create(
        <ProgressiveBlurTargetFrame backdropId="chat" testID="target">
          <Text>Content</Text>
        </ProgressiveBlurTargetFrame>,
      );
    });

    expect(renderer!.root.findAllByType('LiquidBackdropHostView' as never)).toHaveLength(0);
    expect(renderer!.root.findByType(View).props.testID).toBe('target');
  });
});
