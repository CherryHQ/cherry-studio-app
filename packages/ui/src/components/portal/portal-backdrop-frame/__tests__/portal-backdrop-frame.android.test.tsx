import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PortalBackdropFrame } from '../portal-backdrop-frame.android';

let mockSupportsAndroidGpuMaterial = true;

jest.mock('../../../../../../../modules/liquid-material', () => {
  const React = jest.requireActual('react');
  return {
    ACTIVE_LIQUID_BACKDROP_ID: '__active__',
    LiquidBackdropHostView: (props: object) => React.createElement('LiquidBackdropHostView', props),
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

describe('PortalBackdropFrame.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockSupportsAndroidGpuMaterial = true;
  });

  it('wraps app content in the root ACTIVE_LIQUID_BACKDROP_ID host when GPU material is supported', () => {
    act(() => {
      renderer = create(
        <PortalBackdropFrame>
          <View testID="app-content" />
        </PortalBackdropFrame>,
      );
    });

    const host = renderer!.root.findByType('LiquidBackdropHostView' as never);
    expect(host.props.backdropId).toBe('__active__');
    expect(host.findByProps({ testID: 'app-content' })).toBeDefined();
  });

  it('passes children through without a native host when GPU material is unsupported', () => {
    mockSupportsAndroidGpuMaterial = false;
    act(() => {
      renderer = create(
        <PortalBackdropFrame>
          <View testID="app-content" />
        </PortalBackdropFrame>,
      );
    });

    expect(renderer!.root.findAllByType('LiquidBackdropHostView' as never)).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'app-content' })).toBeDefined();
  });
});
