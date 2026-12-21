import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import { SurfaceFrame } from '../surface-frame.ios';

jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    const { View: MockView } = jest.requireActual('react-native');

    return React.createElement(MockView, { ...props, testID: 'glass-view' }, children);
  },
  isGlassEffectAPIAvailable: () => true,
  isLiquidGlassAvailable: () => true,
}));

let mockTheme = 'light';

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn((className: string) => ({
    backgroundColor: `resolved:${className}`,
  })),
  useUniwind: () => ({ theme: mockTheme }),
}));

describe('SurfaceFrame.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockTheme = 'light';
    jest.clearAllMocks();
  });

  it('renders interactive tinted glass with shared geometry', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-card"
          cornerRadius={20}
          interactive
          style={{ height: 40 }}
          tintClassName="bg-card"
          tintColor="#123456"
        >
          <View testID="content" />
        </SurfaceFrame>,
      );
    });

    const glass = renderer!.root.findByProps({ testID: 'glass-view' });

    expect(glass.props).toMatchObject({
      glassEffectStyle: 'regular',
      isInteractive: true,
      tintColor: '#123456',
    });
    expect(StyleSheet.flatten(glass.props.style)).toEqual({
      borderRadius: 20,
      height: 40,
      overflow: 'hidden',
    });
    expect(renderer!.root.findByProps({ testID: 'content' })).toBeDefined();
    expect(useResolveClassNames).not.toHaveBeenCalled();
  });

  it('resolves a tint class only when glass uses it', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-sidebar-accent"
          cornerRadius={20}
          tintClassName="bg-sidebar-accent"
        />,
      );
    });

    expect(useResolveClassNames).toHaveBeenCalledWith('bg-sidebar-accent');
    expect(renderer!.root.findByProps({ testID: 'glass-view' }).props.tintColor).toBe(
      'resolved:bg-sidebar-accent',
    );
  });

  test.each([
    ['dark', 'dark'],
    ['light', 'light'],
    ['custom', 'auto'],
  ])('renders untinted interactive glass for the %s theme', (theme, colorScheme) => {
    mockTheme = theme;

    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-card/95 border border-border rounded-full"
          cornerRadius={9999}
          interactive
          tintColor={undefined}
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'glass-view' }).props).toMatchObject({
      colorScheme,
      glassEffectStyle: 'regular',
      isInteractive: true,
      tintColor: undefined,
    });
    expect(useResolveClassNames).not.toHaveBeenCalled();
  });

  it('ignores fallbackOverlayClassName when Liquid Glass is active', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-popover rounded-4xl"
          cornerRadius={32}
          fallbackOverlayClassName="dark:bg-secondary"
          tintColor={undefined}
        >
          <View testID="content" />
        </SurfaceFrame>,
      );
    });

    const glass = renderer!.root.findByProps({ testID: 'glass-view' });
    expect(glass.findAllByProps({ className: 'dark:bg-secondary' })).toHaveLength(0);
    expect(
      glass.findAll((node) => node.type === View && node.props.testID === 'content'),
    ).toHaveLength(1);
  });

  it('maps material="clear" to GlassView glassEffectStyle="clear"', () => {
    act(() => {
      renderer = create(
        <SurfaceFrame
          className="bg-card rounded-full"
          cornerRadius={9999}
          interactive
          material="clear"
          tintColor={undefined}
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'glass-view' }).props).toMatchObject({
      glassEffectStyle: 'clear',
      isInteractive: true,
    });
  });
});
