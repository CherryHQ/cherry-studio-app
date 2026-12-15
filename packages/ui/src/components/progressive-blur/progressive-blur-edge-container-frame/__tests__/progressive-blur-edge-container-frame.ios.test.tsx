import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlurEdgeContainerFrame } from '../progressive-blur-edge-container-frame.ios';

let mockSupportsNativeScrollEdgeEffects = true;

jest.mock('../../../../../../../modules/liquid-material', () => {
  const React = jest.requireActual('react');
  return {
    LiquidScrollEdgeEffectView: (props: object) =>
      React.createElement('LiquidScrollEdgeEffectView', props),
    liquidMaterialCapabilities: {
      get supportsNativeScrollEdgeEffects() {
        return mockSupportsNativeScrollEdgeEffects;
      },
      supportsAndroidGpuMaterial: false,
      supportsAndroidAgsl: false,
    },
  };
});

describe('ProgressiveBlurEdgeContainerFrame.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockSupportsNativeScrollEdgeEffects = true;
  });

  it('mounts official LiquidScrollEdgeEffectView on iOS 26+', () => {
    act(() => {
      renderer = create(
        <ProgressiveBlurEdgeContainerFrame
          backdropId="sidebar"
          edge="top"
          effectStyle="soft"
          testID="edge"
        >
          <Text>Header</Text>
        </ProgressiveBlurEdgeContainerFrame>,
      );
    });

    const container = renderer!.root.findByType('LiquidScrollEdgeEffectView' as never);
    expect(container.props).toMatchObject({
      backdropId: 'sidebar',
      edge: 'top',
      effectStyle: 'soft',
      enabled: true,
      testID: 'edge',
    });
  });

  it('falls back to a pass-through View on iOS < 26', () => {
    mockSupportsNativeScrollEdgeEffects = false;

    act(() => {
      renderer = create(
        <ProgressiveBlurEdgeContainerFrame backdropId="sidebar" edge="top" testID="edge">
          <Text>Header</Text>
        </ProgressiveBlurEdgeContainerFrame>,
      );
    });

    expect(renderer!.root.findAllByType('LiquidScrollEdgeEffectView' as never)).toHaveLength(0);
    expect(renderer!.root.findByType(View).props).toMatchObject({
      pointerEvents: 'box-none',
      testID: 'edge',
    });
  });
});
