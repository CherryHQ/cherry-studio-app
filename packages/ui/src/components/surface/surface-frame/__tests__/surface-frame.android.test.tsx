import { Platform, StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import {
  LiquidBackdropScope,
  LiquidBackdropTargetBoundary,
} from '../../../../utils/liquid-backdrop-context';
import { MenuOverlay } from '../../../menu/menu-overlay';
import { SurfaceFrame } from '../surface-frame.android';

let mockSupportsAndroidGpuMaterial = true;

jest.mock('../../../../../../../modules/liquid-material', () => {
  const React = jest.requireActual('react');
  return {
    ACTIVE_LIQUID_BACKDROP_ID: '__active__',
    LiquidGlassSurfaceView: (props: object) => React.createElement('LiquidGlassSurfaceView', props),
    liquidMaterialCapabilities: {
      supportsNativeScrollEdgeEffects: false,
      get supportsAndroidGpuMaterial() {
        return mockSupportsAndroidGpuMaterial;
      },
      get supportsAndroidAgsl() {
        return mockSupportsAndroidGpuMaterial;
      },
    },
    requestLiquidBackdropRescan: jest.fn(),
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn((className: string) => ({
    backgroundColor: `resolved:${className}`,
  })),
  useUniwind: () => ({ theme: 'dark' }),
}));

describe('SurfaceFrame.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockSupportsAndroidGpuMaterial = true;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('renders the complete fallback style outside a backdrop scope without resolving theme hooks', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-card rounded-2xl"
          cornerRadius={16}
          style={{ height: 48 }}
          testID="surface-frame"
          tintClassName="bg-card"
        />,
      );
    });

    const frame = renderer!.root.findByType(View);

    expect(frame.props.className).toBe('bg-card rounded-2xl');
    expect(StyleSheet.flatten(frame.props.style)).toEqual({
      borderRadius: 16,
      height: 48,
      overflow: 'hidden',
    });
    expect(useResolveClassNames).not.toHaveBeenCalled();
  });

  it('renders GPU LiquidGlassSurfaceView when positioned as a sibling overlay inside a backdrop scope', () => {
    act(() => {
      renderer = create(
        <LiquidBackdropScope backdropId="chat-scope">
          <SurfaceFrame
            className="bg-card rounded-full"
            cornerRadius={9999}
            style={{ height: 40, width: 40 }}
            testID="surface-frame"
            tintClassName="bg-card"
          >
            <View testID="surface-content" />
          </SurfaceFrame>
        </LiquidBackdropScope>,
      );
    });

    const glass = renderer!.root.findByType('LiquidGlassSurfaceView' as never);
    expect(glass.props).toMatchObject({
      backdropId: 'chat-scope',
      blurRadius: 11,
      cornerRadius: 9999,
      isDark: true,
      refractionStrength: 0.35,
      specularColor: 'resolved:bg-constant-white',
      testID: 'surface-frame',
      tintColor: 'resolved:bg-card',
    });
  });

  it('falls back to a plain View inside LiquidBackdropTargetBoundary to prevent RenderNode recursion', () => {
    act(() => {
      renderer = create(
        <LiquidBackdropScope backdropId="chat-scope">
          <LiquidBackdropTargetBoundary>
            <SurfaceFrame
              className="bg-card rounded-2xl"
              cornerRadius={16}
              testID="surface-frame"
            />
          </LiquidBackdropTargetBoundary>
        </LiquidBackdropScope>,
      );
    });

    expect(renderer!.root.findAllByType('LiquidGlassSurfaceView' as never)).toHaveLength(0);
    expect(renderer!.root.findByType(View).props.testID).toBe('surface-frame');
  });

  it('lets a message menu sample its own transcript only after crossing the window boundary', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const menu = (backdropId: string) => (
      <LiquidBackdropScope backdropId={backdropId}>
        <LiquidBackdropTargetBoundary>
          <SurfaceFrame
            backdropSampling="active"
            className="bg-card"
            cornerRadius={16}
            testID="row"
          />
          <MenuOverlay isOpen isVisible onClose={jest.fn()} onClosed={jest.fn()}>
            <SurfaceFrame
              backdropSampling="active"
              className="bg-popover"
              cornerRadius={32}
              testID="more"
            />
          </MenuOverlay>
        </LiquidBackdropTargetBoundary>
      </LiquidBackdropScope>
    );
    act(() => {
      renderer = create(menu('chat'));
    });

    const glass = () => renderer!.root.findByType('LiquidGlassSurfaceView' as never);
    expect(glass().props).toMatchObject({ backdropId: 'chat', testID: 'more' });
    expect(renderer!.root.findByProps({ testID: 'row' }).findByType(View).props.className).toBe(
      'bg-card',
    );

    act(() => renderer!.update(menu('other-chat')));
    expect(glass().props.backdropId).toBe('other-chat');
  });

  it('renders a non-interactive fallback overlay before the surface content', () => {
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

    expect(frame.props.className).toBe('bg-popover rounded-4xl');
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

  it('samples the active host for cross-window overlays while respecting target boundaries', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          backdropSampling="active"
          className="bg-popover rounded-3xl"
          cornerRadius={17.6}
          interactive
          material="clear"
          testID="active-overlay"
        />,
      );
    });

    const glass = renderer!.root.findByType('LiquidGlassSurfaceView' as never);
    expect(glass.props).toMatchObject({
      backdropId: '__active__',
      interactive: true,
      materialVariant: 'clear',
    });
    // The active host can be absent, even on a device with full GPU support.
    expect(StyleSheet.flatten(glass.props.style).backgroundColor).toBe('resolved:bg-card');

    act(() => {
      renderer!.update(
        <LiquidBackdropTargetBoundary>
          <SurfaceFrame
            backdropSampling="active"
            className="bg-popover rounded-3xl"
            cornerRadius={17.6}
            testID="inside-target"
          />
        </LiquidBackdropTargetBoundary>,
      );
    });

    expect(renderer!.root.findAllByType('LiquidGlassSurfaceView' as never)).toHaveLength(0);
  });

  it('uses the high-legibility tinted preset and defaults untinted menus to bg-popover', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          backdropSampling="active"
          className="bg-popover rounded-4xl"
          cornerRadius={20.8}
          material="tinted"
          testID="menu-overlay"
        />,
      );
    });

    const glass = renderer!.root.findByType('LiquidGlassSurfaceView' as never);
    expect(glass.props).toMatchObject({
      backdropId: '__active__',
      blurRadius: 20,
      cornerRadius: 20.8,
      isDark: true,
      materialVariant: 'tinted',
      refractionStrength: 0.16,
      specularOpacity: 0.24,
      testID: 'menu-overlay',
      tintColor: 'resolved:bg-popover',
      tintOpacity: 0.68,
    });
    expect(StyleSheet.flatten(glass.props.style).backgroundColor).toBe('resolved:bg-popover');
  });
});
