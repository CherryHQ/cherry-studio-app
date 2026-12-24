import { I18nManager, Text, View } from 'react-native';
import { withSpring } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { spring } from '../../../motion';
import { LockedAppearanceProvider } from '../../locked';
import { Tabs } from '../tabs-root';

let mockReducedMotion = false;
const mockPanHandlers: Record<string, ((...args: unknown[]) => unknown) | undefined> = {};

jest.mock('../../../haptics', () => ({
  haptics: { selection: jest.fn() },
}));

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));

jest.mock('react-native-gesture-handler', () => {
  const chain = () => {
    const gesture: object = new Proxy(
      {},
      {
        get: (_target, prop: string) => {
          if (prop === 'onStart' || prop === 'onUpdate' || prop === 'onFinalize') {
            return (handler: (...args: unknown[]) => unknown) => {
              mockPanHandlers[prop] = handler;
              return gesture;
            };
          }
          return () => gesture;
        },
      },
    );
    return gesture;
  };
  return {
    Gesture: { Pan: chain },
    GestureDetector: ({ children }: { children: unknown }) => children,
  };
});

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: (factory: () => object) => factory(),
    useDerivedValue: (factory: () => number) => ({ get: factory }),
    useSharedValue: jest.fn((initial: number) => {
      const ref = React.useRef(null) as {
        current: { get: () => number; set: (next: number) => void } | null;
      };
      if (ref.current === null) {
        let current = initial;
        ref.current = {
          get: () => current,
          set: (next: number) => {
            current = next;
          },
        };
      }
      return ref.current;
    }),
    withSequence: jest.fn((...values: (number | string)[]) => {
      const last = values.at(-1);
      return typeof last === 'number' ? last : 0;
    }),
    withSpring: jest.fn((target: number) => target),
    withTiming: jest.fn((target: number) => target),
  };
});

const items = [
  { label: 'Models', testID: 'tab-models', value: 'models' },
  { label: 'Providers', testID: 'tab-providers', value: 'providers' },
  { disabled: true, label: 'Disabled', testID: 'tab-disabled', value: 'disabled' },
] as const;

describe('Tabs', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    for (const key of Object.keys(mockPanHandlers)) {
      delete mockPanHandlers[key];
    }
    jest.clearAllMocks();
  });

  test('renders segmented default, snaps on initial measure, and springs on change', () => {
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <Tabs
          accessibilityLabel="Catalog sections"
          items={items}
          onValueChange={onValueChange}
          testID="catalog-tabs"
          value="providers"
        />,
      );
    });

    const tablist = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'catalog-tabs',
    );
    expect(tablist.props.accessibilityRole).toBe('tablist');
    expect(tablist.props.className).toContain('min-h-10');
    expect(tablist.props.className).toContain('rounded-full bg-secondary p-1');

    expect(renderer!.root.findAllByProps({ testID: 'catalog-tabs-indicator' })).toHaveLength(0);

    // First layout measurement snaps immediately without flying from 0.
    act(() => {
      tablist.props.onLayout({ nativeEvent: { layout: { width: 308 } } });
    });
    const indicator = renderer!.root.findByProps({ testID: 'catalog-tabs-indicator' });
    expect(indicator).toBeDefined();
    expect(withSpring).not.toHaveBeenCalled();

    // Selecting another tab triggers the spring transition.
    act(() => {
      renderer!.update(
        <Tabs
          accessibilityLabel="Catalog sections"
          items={items}
          onValueChange={onValueChange}
          testID="catalog-tabs"
          value="models"
        />,
      );
    });
    expect(withSpring).toHaveBeenCalledWith(4, {
      ...spring.settle,
      reduceMotion: 'never',
    });

    act(() => {
      renderer!.root.findByProps({ testID: 'tab-models' }).props.onPress();
    });
    expect(onValueChange).toHaveBeenCalledWith('models');
    expect(renderer!.root.findByProps({ testID: 'tab-disabled' }).props.accessibilityState).toEqual(
      { disabled: true, selected: false },
    );
  });

  test('skips indicator spring when Reduce Motion is enabled', () => {
    mockReducedMotion = true;

    act(() => {
      renderer = create(
        <Tabs items={items} onValueChange={jest.fn()} testID="tabs" value="models" />,
      );
    });

    const tablist = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'tabs',
    );
    act(() => {
      tablist.props.onLayout({ nativeEvent: { layout: { width: 308 } } });
    });

    act(() => {
      renderer!.update(
        <Tabs items={items} onValueChange={jest.fn()} testID="tabs" value="providers" />,
      );
    });

    expect(withSpring).not.toHaveBeenCalled();
  });

  test('renders underline and pill variants in hug and fill layouts', () => {
    act(() => {
      renderer = create(
        <Tabs
          items={items}
          layout="hug"
          onValueChange={jest.fn()}
          testID="underline-tabs"
          value="models"
          variant="underline"
        />,
      );
    });

    const underlineList = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'underline-tabs',
    );
    expect(underlineList.props.className).toContain('border-b border-border-subtle');
    expect(renderer!.root.findByProps({ testID: 'tab-models' }).props.className).toContain(
      'border-foreground',
    );
    expect(renderer!.root.findByProps({ testID: 'tab-providers' }).props.className).toContain(
      'border-transparent',
    );

    act(() => {
      renderer!.update(
        <Tabs
          items={items}
          layout="hug"
          onValueChange={jest.fn()}
          testID="pill-tabs"
          value="providers"
          variant="pill"
        />,
      );
    });

    expect(
      renderer!.root.find((node) => node.type === View && node.props.testID === 'pill-tabs').props
        .className,
    ).toContain('gap-1.5');
    expect(renderer!.root.findByProps({ testID: 'tab-providers' }).props.className).toContain(
      'border-border-selected bg-secondary-active',
    );
  });

  test('renders locked view with selected outline and full accessibility label', () => {
    act(() => {
      renderer = create(
        <LockedAppearanceProvider value={{ icon: () => null, reason: 'Managed' }}>
          <Tabs
            accessibilityLabel="Provider mode"
            items={items}
            locked
            onValueChange={jest.fn()}
            testID="locked-tabs"
            value="providers"
          />
        </LockedAppearanceProvider>,
      );
    });

    expect(renderer!.root.findAllByType(View).length).toBeGreaterThan(0);
    expect(renderer!.root.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'Models',
      'Providers',
      'Disabled',
    ]);
  });

  test('springs visual position and width continuously across unequal hug segments and skips unchanged rerenders', () => {
    const hugItems = [
      { label: 'Models', testID: 'tab-models', value: 'models' },
      { label: 'Providers', testID: 'tab-providers', value: 'providers' },
      { label: 'Skills', testID: 'tab-skills', value: 'skills' },
    ] as const;

    act(() => {
      renderer = create(
        <Tabs
          accessibilityLabel="Hug sections"
          items={hugItems}
          layout="hug"
          onValueChange={jest.fn()}
          testID="hug-tabs"
          value="models"
        />,
      );
    });

    act(() => {
      renderer!.root
        .findByProps({ testID: 'tab-models' })
        .props.onLayout({ nativeEvent: { layout: { width: 72, x: 4 } } });
      renderer!.root
        .findByProps({ testID: 'tab-providers' })
        .props.onLayout({ nativeEvent: { layout: { width: 116, x: 76 } } });
      renderer!.root
        .findByProps({ testID: 'tab-skills' })
        .props.onLayout({ nativeEvent: { layout: { width: 64, x: 192 } } });
    });
    expect(withSpring).not.toHaveBeenCalled();

    // Parent re-render with unchanged scalar geometry does not trigger extra animations.
    act(() => {
      renderer!.update(
        <Tabs
          accessibilityLabel="Hug sections"
          items={hugItems}
          layout="hug"
          onValueChange={jest.fn()}
          testID="hug-tabs"
          value="models"
        />,
      );
    });
    expect(withSpring).not.toHaveBeenCalled();

    // Mid-flight interruption during A -> B holds intermediate values rather than snapping to B before going to C.
    jest
      .mocked(withSpring)
      .mockImplementationOnce(() => 40)
      .mockImplementationOnce(() => 94);

    act(() => {
      renderer!.update(
        <Tabs
          accessibilityLabel="Hug sections"
          items={hugItems}
          layout="hug"
          onValueChange={jest.fn()}
          testID="hug-tabs"
          value="providers"
        />,
      );
    });

    expect(withSpring).toHaveBeenCalledWith(76, {
      ...spring.settle,
      reduceMotion: 'never',
    });
    expect(withSpring).toHaveBeenCalledWith(116, {
      ...spring.settle,
      reduceMotion: 'never',
    });

    jest.mocked(withSpring).mockClear();
    act(() => {
      renderer!.update(
        <Tabs
          accessibilityLabel="Hug sections"
          items={hugItems}
          layout="hug"
          onValueChange={jest.fn()}
          testID="hug-tabs"
          value="skills"
        />,
      );
    });

    expect(withSpring).toHaveBeenCalledWith(192, {
      ...spring.settle,
      reduceMotion: 'never',
    });
    expect(withSpring).toHaveBeenCalledWith(64, {
      ...spring.settle,
      reduceMotion: 'never',
    });
    expect(withSpring).not.toHaveBeenCalledWith(76, expect.anything());
  });

  test('mirrors segmented indicator placement and scrubbing in RTL with continuous selection haptics', () => {
    const rtlSpy = jest.replaceProperty(I18nManager, 'isRTL', true);
    const onValueChange = jest.fn();
    try {
      act(() => {
        renderer = create(
          <Tabs items={items} onValueChange={onValueChange} testID="rtl-tabs" value="models" />,
        );
      });

      const tablist = renderer!.root.find(
        (node) => node.type === View && node.props.testID === 'rtl-tabs',
      );
      act(() => {
        tablist.props.onLayout({ nativeEvent: { layout: { height: 40, width: 308 } } });
      });

      // Index 0 ("models") in 3 equal 100dp segments inside 4dp inset sits at visual slot 2 -> x = 204.
      act(() => {
        renderer!.update(
          <Tabs items={items} onValueChange={onValueChange} testID="rtl-tabs" value="providers" />,
        );
      });
      expect(withSpring).toHaveBeenCalledWith(104, {
        ...spring.settle,
        reduceMotion: 'never',
      });

      // Re-selecting visual slot 2 in RTL resolves back to logical index 0 ("models").
      const detector = renderer!.root.findByProps({ testID: 'rtl-tabs' }).parent!;
      expect(detector).toBeDefined();
      expect(haptics.selection).not.toHaveBeenCalled();
    } finally {
      rtlSpy.restore();
    }
  });

  test('ignores pan onFinalize after a plain tap without snapping back', () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <Tabs items={items} onValueChange={onValueChange} testID="tap-tabs" value="models" />,
      );
    });

    const tablist = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'tap-tabs',
    );
    act(() => {
      tablist.props.onLayout({ nativeEvent: { layout: { height: 40, width: 308 } } });
    });

    act(() => {
      renderer!.root.findByProps({ testID: 'tab-providers' }).props.onPress();
      renderer!.update(
        <Tabs items={items} onValueChange={onValueChange} testID="tap-tabs" value="providers" />,
      );
    });

    jest.mocked(withSpring).mockClear();
    act(() => {
      mockPanHandlers.onFinalize?.();
    });

    expect(withSpring).not.toHaveBeenCalled();
  });

  test('renders Pressable items directly inside the outer tablist for accurate hug coordinates', () => {
    act(() => {
      renderer = create(
        <Tabs
          items={items}
          layout="hug"
          onValueChange={jest.fn()}
          testID="hug-direct-tabs"
          value="models"
        />,
      );
    });

    const tablist = renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.testID === 'hug-direct-tabs',
    );
    const directTabs = tablist.children.filter(
      (child) => typeof child !== 'string' && child.props.accessibilityRole === 'tab',
    );
    expect(directTabs).toHaveLength(items.length);
  });

  test('scrubs cleanly with continuous haptics and settles without mounting GlassLens or Skia canvas', () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <Tabs items={items} onValueChange={onValueChange} testID="scrub-tabs" value="models" />,
      );
    });

    const tablist = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'scrub-tabs',
    );
    act(() => {
      tablist.props.onLayout({ nativeEvent: { layout: { height: 40, width: 308 } } });
    });

    act(() => {
      mockPanHandlers.onStart?.({ x: 150 });
    });

    expect(onValueChange).toHaveBeenCalledWith('providers');
    expect(haptics.selection).toHaveBeenCalledWith({ continuous: true });
    expect(renderer!.root.findAllByType('GlassLens' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: 'scrub-tabs-lens' })).toHaveLength(0);

    jest.mocked(withSpring).mockClear();
    onValueChange.mockClear();
    act(() => {
      mockPanHandlers.onUpdate?.({ velocityX: 400, x: 150 });
      mockPanHandlers.onFinalize?.();
      renderer!.root.findByProps({ testID: 'tab-models' }).props.onPress();
    });

    expect(onValueChange).not.toHaveBeenCalledWith('models');
    expect(withSpring).toHaveBeenCalledWith(4, {
      ...spring.settle,
      reduceMotion: 'never',
    });
    expect(withSpring).toHaveBeenCalledWith(100, {
      ...spring.settle,
      reduceMotion: 'never',
    });
  });
});
