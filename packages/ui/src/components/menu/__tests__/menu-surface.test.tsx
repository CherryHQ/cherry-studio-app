import type { ReactNode } from 'react';
import { Platform, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { pressSurface } from '../../../utils/press-surface';
import { MenuSurface } from '../menu-surface';

let mockResolvedRadius: { borderRadius?: number } = { borderRadius: 32 };

jest.mock('react-native-gesture-handler', () => {
  const React = jest.requireActual('react');
  return {
    GestureDetector: ({ children, gesture }: { children?: ReactNode; gesture: unknown }) =>
      React.createElement('GestureDetectorMock', { gesture }, children),
    useTapGesture: (config: unknown) => config,
  };
});

jest.mock('../../surface/surface-frame/surface-frame', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  return {
    SurfaceFrame: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement(MockView, { ...props, testID: 'surface-frame' }, children),
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: () => mockResolvedRadius,
}));

describe('MenuSurface', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockResolvedRadius = { borderRadius: 32 };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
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
    expect(classes).toContain('rounded-4xl');
    expect(classes).toContain('border-continuous');
    expect(classes).not.toContain('dark:bg-secondary');
    expect(surfaceFrame.props.fallbackOverlayClassName).toBe('dark:bg-secondary');
    expect(surfaceFrame.props.backdropSampling).toBe('active');
    expect(surfaceFrame.props.material).toBe('tinted');
    expect(surfaceFrame.props.tintClassName).toBeUndefined();
    expect(surfaceFrame.props.tintColor).toBeUndefined();
    expect(surfaceFrame.props.cornerRadius).toBe(32);
    expect(surfaceFrame.props.style).toMatchObject({ borderCurve: 'continuous' });
  });

  it('allows overriding the default tinted material', () => {
    act(() => {
      renderer = create(
        <MenuSurface material="frosted">
          <Text>Item</Text>
        </MenuSurface>,
      );
    });

    const surfaceFrame = renderer!.root.findByProps({ testID: 'surface-frame' });
    expect(surfaceFrame.props.material).toBe('frosted');
  });

  it('falls back to the concentric rounded-4xl token radius when class resolution omits a number', () => {
    mockResolvedRadius = {};
    act(() => {
      renderer = create(
        <MenuSurface>
          <Text>Item</Text>
        </MenuSurface>,
      );
    });

    const surfaceFrame = renderer!.root.findByProps({ testID: 'surface-frame' });
    expect(surfaceFrame.props.cornerRadius).toBe(pressSurface.menu.outerRadiusPx);
  });

  it('forwards optional tintClassName to SurfaceFrame', () => {
    act(() => {
      renderer = create(
        <MenuSurface tintClassName="bg-popover">
          <Text>Item</Text>
        </MenuSurface>,
      );
    });

    const surfaceFrame = renderer!.root.findByProps({ testID: 'surface-frame' });
    expect(surfaceFrame.props.tintClassName).toBe('bg-popover');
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

  it.each([true, false])(
    'wraps the Android surface container in a disabled gesture barrier (elevated: %s)',
    (elevated) => {
      jest.replaceProperty(Platform, 'OS', 'android');

      act(() => {
        renderer = create(
          <MenuSurface elevated={elevated}>
            <View testID="menu-child" />
          </MenuSurface>,
        );
      });

      const detector = renderer!.root.findByType('GestureDetectorMock' as never);
      expect(detector.props.gesture).toEqual({ disableReanimated: true, enabled: false });
      expect(
        detector.findAll((node) => node.type === View && node.props.testID === 'menu-child'),
      ).toHaveLength(1);
    },
  );
});
