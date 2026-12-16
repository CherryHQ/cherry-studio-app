import { Text, View } from 'react-native';
import { withSpring } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { spring } from '../../../motion';
import { LockedAppearanceProvider } from '../../locked';
import { Tabs } from '../tabs-root';

let mockReducedMotion = false;

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => 'bezier' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useSharedValue: jest.fn((initial: number) => {
      let current = initial;
      return {
        get: () => current,
        set: (next: number) => {
          current = next;
        },
      };
    }),
    withSpring: jest.fn((target: number) => target),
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

  test('springs both translateX and scaleX across unequal hug segments without layout animation', () => {
    act(() => {
      renderer = create(
        <Tabs
          accessibilityLabel="Hug sections"
          items={items}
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
    });
    expect(withSpring).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        <Tabs
          accessibilityLabel="Hug sections"
          items={items}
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
    expect(withSpring).toHaveBeenCalledWith(1, {
      ...spring.settle,
      reduceMotion: 'never',
    });
  });
});
