import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MenuSurface } from '../menu-surface';

jest.mock('../../surface/surface-frame/surface-frame', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  return {
    SurfaceFrame: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement(MockView, { ...props, testID: 'surface-frame' }, children),
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ borderRadius: 32 }),
}));

jest.mock('heroui-native/utils', () => {
  const { twMerge } = jest.requireActual('tailwind-merge');
  return { cn: (...values: unknown[]) => twMerge(values.filter(Boolean).join(' ')) };
});

describe('MenuSurface', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps elevated bg-popover opaque and layers dark:bg-secondary on fallbackOverlayClassName', () => {
    act(() => {
      renderer = create(
        <MenuSurface>
          <Text>Item</Text>
        </MenuSurface>,
      );
    });

    const surfaceFrame = renderer!.root.findByProps({ testID: 'surface-frame' });
    const classes = String(surfaceFrame.props.className).split(/\s+/);

    expect(classes).toContain('bg-popover');
    expect(classes).not.toContain('dark:bg-secondary');
    expect(surfaceFrame.props.fallbackOverlayClassName).toBe('dark:bg-secondary');
    expect(surfaceFrame.props.tintColor).toBeUndefined();
    expect(surfaceFrame.props.cornerRadius).toBe(32);
  });

  it('renders without SurfaceFrame when not elevated', () => {
    act(() => {
      renderer = create(
        <MenuSurface elevated={false}>
          <View testID="menu-child" />
        </MenuSurface>,
      );
    });

    expect(renderer!.root.findAllByProps({ testID: 'surface-frame' })).toHaveLength(0);
    expect(
      renderer!.root.findAll((node) => node.type === View && node.props.testID === 'menu-child'),
    ).toHaveLength(1);
  });
});
