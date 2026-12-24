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

  it('renders a single clipped frame preserving geometry and alignment without injecting flexGrow', () => {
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
    const frameHost = frame.find((node) => typeof node.type === 'string');
    const frameChildren = frameHost.children.filter((child) => typeof child !== 'string');
    const resolvedStyle = StyleSheet.flatten(frame.props.style);

    expect(frame.props.className).toBe('bg-sidebar-accent rounded-full shadow-md');
    expect(resolvedStyle).toEqual({
      alignItems: 'center',
      borderRadius: 9999,
      flexDirection: 'row',
      height: 44,
      justifyContent: 'center',
      overflow: 'hidden',
      width: 44,
    });
    expect(resolvedStyle?.flexGrow).toBeUndefined();
    expect(frameChildren).toHaveLength(1);
    expect(frameChildren[0]?.props.testID).toBe('surface-content');
    expect(useResolveClassNames).not.toHaveBeenCalled();
  });

  it('does not inject flexGrow into auto-sized column surfaces', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-card/95 border border-border rounded-full"
          cornerRadius={9999}
          style={{ maxWidth: '100%' }}
          testID="surface-frame"
        >
          <View testID="surface-content" />
        </SurfaceFrame>,
      );
    });

    const frame = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'surface-frame',
    );
    const resolvedStyle = StyleSheet.flatten(frame.props.style);
    const views = renderer!.root.findAllByType(View);

    expect(resolvedStyle).toEqual({
      borderRadius: 9999,
      maxWidth: '100%',
      overflow: 'hidden',
    });
    expect(
      views.every((view) => StyleSheet.flatten(view.props.style)?.flexGrow === undefined),
    ).toBe(true);
  });

  it('renders fallbackOverlayClassName inside the clipped frame before children', () => {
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
    const frameHost = frame.find((node) => typeof node.type === 'string');
    const frameChildren = frameHost.children.filter((child) => typeof child !== 'string');

    expect(StyleSheet.flatten(frame.props.style)).toEqual({
      borderRadius: 32,
      overflow: 'hidden',
    });
    expect(frameChildren[0]?.props).toMatchObject({
      className: 'dark:bg-secondary',
      pointerEvents: 'none',
    });
    expect(StyleSheet.flatten(frameChildren[0]?.props.style)).toEqual({
      bottom: 0,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    });
    expect(frameChildren[1]?.props.testID).toBe('surface-content');
  });
});
