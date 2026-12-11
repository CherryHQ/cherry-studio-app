import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import { SurfaceFrame } from '../surface-frame.ios';

jest.mock('expo-glass-effect', () => ({
  GlassView: () => {
    throw new Error('GlassView must not render when Liquid Glass is unavailable.');
  },
  isGlassEffectAPIAvailable: () => false,
  isLiquidGlassAvailable: () => false,
}));

jest.mock('uniwind', () => ({ useResolveClassNames: jest.fn() }));

describe('SurfaceFrame.ios fallback', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps shadow and geometry outside the clip and preserves child alignment', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-sidebar-accent rounded-full shadow-md"
          cornerRadius={9999}
          style={[
            { height: 44, width: 44 },
            { alignItems: 'center', flexDirection: 'row', justifyContent: 'center' },
          ]}
          testID="surface-frame"
          tintClassName="bg-sidebar-accent"
        >
          <View testID="surface-content" />
        </SurfaceFrame>,
      );
    });

    const frame = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'surface-frame',
    );
    const clip = frame.find(
      (node) => node.type === View && StyleSheet.flatten(node.props.style)?.overflow === 'hidden',
    );

    expect(frame.props.className).toBe('bg-sidebar-accent rounded-full shadow-md');
    expect(StyleSheet.flatten(frame.props.style)).toEqual({
      borderRadius: 9999,
      height: 44,
      width: 44,
    });
    expect(StyleSheet.flatten(clip.props.style)).toEqual({
      alignItems: 'center',
      borderRadius: 9999,
      flexDirection: 'row',
      flexGrow: 1,
      flexShrink: 1,
      justifyContent: 'center',
      overflow: 'hidden',
    });
    expect(clip.findAllByProps({ testID: 'surface-content' }).length).toBeGreaterThan(0);
    expect(useResolveClassNames).not.toHaveBeenCalled();
  });

  it('renders fallbackOverlayClassName inside the clipped container before children', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-popover rounded-4xl"
          cornerRadius={32}
          fallbackOverlayClassName="dark:bg-secondary"
          testID="surface-frame"
        >
          <View testID="surface-content" />
        </SurfaceFrame>,
      );
    });

    const frame = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'surface-frame',
    );
    const clip = frame.find(
      (node) => node.type === View && StyleSheet.flatten(node.props.style)?.overflow === 'hidden',
    );
    const clipHost = clip.find((node) => typeof node.type === 'string');
    const clipChildren = clipHost.children.filter((child) => typeof child !== 'string');

    expect(clipChildren[0]?.props).toMatchObject({
      className: 'dark:bg-secondary',
      pointerEvents: 'none',
    });
    expect(StyleSheet.flatten(clipChildren[0]?.props.style)).toEqual({
      bottom: 0,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    });
    expect(clipChildren[1]?.props.testID).toBe('surface-content');
  });
});
