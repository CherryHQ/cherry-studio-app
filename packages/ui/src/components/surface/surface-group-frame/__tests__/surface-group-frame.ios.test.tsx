import type { ReactNode } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SurfaceGroupFrame } from '../surface-group-frame.ios';

let mockGlassAvailable = true;
let mockReducedTransparency = false;

jest.mock('expo-glass-effect', () => ({
  GlassContainer: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    const { View: MockView } = jest.requireActual('react-native');
    return React.createElement(MockView, { ...props, testID: 'glass-container' }, children);
  },
  isGlassEffectAPIAvailable: () => mockGlassAvailable,
  isLiquidGlassAvailable: () => mockGlassAvailable,
}));

jest.mock('uniwind', () => ({
  withUniwind: (Component: unknown) => Component,
}));

jest.mock('../../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => mockReducedTransparency,
}));

describe('SurfaceGroupFrame.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockGlassAvailable = true;
    mockReducedTransparency = false;
  });

  test('renders native GlassContainer when Liquid Glass is supported and transparency is enabled', () => {
    act(() => {
      renderer = create(
        <SurfaceGroupFrame pointerEvents="box-none" spacing={12}>
          <View testID="pill" />
        </SurfaceGroupFrame>,
      );
    });

    const container = renderer!.root.findByProps({ testID: 'glass-container' });
    expect(container.props.spacing).toBe(12);
    expect(container.props.pointerEvents).toBe('box-none');
    expect(container.findByProps({ testID: 'pill' })).toBeDefined();
  });

  test('falls back to a plain View when Reduce Transparency is enabled or glass is unavailable', () => {
    mockReducedTransparency = true;
    act(() => {
      renderer = create(
        <SurfaceGroupFrame pointerEvents="box-none" testID="fallback-group">
          <View testID="pill" />
        </SurfaceGroupFrame>,
      );
    });

    expect(renderer!.root.findAllByProps({ testID: 'glass-container' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'fallback-group' }).props.pointerEvents).toBe(
      'box-none',
    );
  });
});
