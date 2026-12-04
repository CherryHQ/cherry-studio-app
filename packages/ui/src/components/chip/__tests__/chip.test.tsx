import { StyleSheet, Text, View } from 'react-native';
import { withSpring, withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { pressMotion } from '../../../motion';
import { Chip } from '../chip';

let mockReducedMotion = false;

jest.mock('../../button/use-button-reduced-motion', () => ({
  useButtonReducedMotion: () => mockReducedMotion,
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  createAnimatedComponent: (component: unknown) => component,
  Easing: { bezier: () => 'bezier' },
  ReduceMotion: { Never: 'never' },
  useAnimatedStyle: jest.fn((read: () => { transform: unknown }) => ({
    get transform() {
      return read().transform;
    },
  })),
  useSharedValue: (initial: number) => {
    const value = jest.requireActual('react').useRef(initial);
    return { get: () => value.current, set: (next: number) => (value.current = next) };
  },
  withSpring: jest.fn((target: number) => target),
  withTiming: jest.fn((target: number) => target),
}));

jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);

jest.mock('heroui-native/utils', () => {
  const { twMerge } = jest.requireActual('tailwind-merge');

  return {
    cn: (...values: unknown[]) => twMerge(values.filter(Boolean).join(' ')),
  };
});

describe('Chip', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
  });

  function render(element: React.ReactElement) {
    act(() => {
      renderer = create(element);
    });

    if (!renderer) {
      throw new Error('Chip renderer was not created.');
    }

    return renderer;
  }

  function findByAccessibilityRole(tree: ReactTestRenderer, role: string) {
    const match = tree.root
      .findAll(
        (node) => typeof node.props.onPress === 'function' && node.props.accessibilityRole === role,
      )
      .at(-1);

    if (!match) {
      throw new Error(`No element with accessibilityRole="${role}" was rendered.`);
    }

    return match;
  }

  test('renders a non-interactive tag with layered neutral colors', () => {
    const tree = render(<Chip.Tag testID="tag">Research</Chip.Tag>);
    const tag = tree.root
      .findAllByProps({ testID: 'tag' })
      .find((node) => typeof node.props.className === 'string');
    const label = tree.root.findByType(Text);

    expect(tag).toBeDefined();
    expect(tree.root.findAll((node) => node.props.accessibilityRole != null)).toHaveLength(0);
    expect(tag?.props.className.split(' ')).toEqual(
      expect.arrayContaining(['border-border', 'bg-secondary', 'rounded-full']),
    );
    expect(label.props.children).toBe('Research');
    expect(label.props.className).toContain('text-foreground');
  });

  test('toggles a selectable chip and exposes its checked state', () => {
    const onSelectedChange = jest.fn();
    const tree = render(
      <Chip.Selectable onSelectedChange={onSelectedChange} selected>
        Web search
      </Chip.Selectable>,
    );
    const selectable = findByAccessibilityRole(tree, 'checkbox');

    expect(selectable.props.accessibilityRole).toBe('checkbox');
    expect(selectable.props.accessibilityState).toEqual({ checked: true, disabled: false });
    expect(selectable.props.className.split(' ')).toEqual(
      expect.arrayContaining(['border-border-selected', 'bg-secondary-active']),
    );

    act(() => selectable.props.onPress());
    expect(onSelectedChange).toHaveBeenCalledWith(false);
  });

  test('keeps an unselected chip within the base neutral hierarchy', () => {
    const tree = render(
      <Chip.Selectable onSelectedChange={jest.fn()} selected={false}>
        Reasoning
      </Chip.Selectable>,
    );
    const selectable = findByAccessibilityRole(tree, 'checkbox');

    expect(selectable.props.accessibilityState.checked).toBe(false);
    const surfaceClasses = selectable.props.className.split(' ');
    expect(surfaceClasses).toEqual(expect.arrayContaining(['border-border', 'bg-secondary']));
    expect(surfaceClasses).not.toContain('border-border-selected');
  });

  test('lays out and paints the selectable chip on its single pressable root', () => {
    const tree = render(
      <View style={{ flexDirection: 'row' }}>
        <Chip.Selectable
          className="flex-1 self-stretch"
          onSelectedChange={jest.fn()}
          selected={false}
          style={{ backgroundColor: 'red' }}
        >
          Search
        </Chip.Selectable>
      </View>,
    );
    const surface = findByAccessibilityRole(tree, 'checkbox').findByType('View');

    expect(surface.props.className.split(' ')).toEqual(
      expect.arrayContaining(['flex-1', 'self-stretch', 'rounded-full']),
    );
    expect(surface.props.className.split(' ')).not.toContain('self-start');
    expect(StyleSheet.flatten(surface.props.style).backgroundColor).toBe('red');
  });

  test('composes an object-style transform with the whole chip press scale', () => {
    const translation = { translateX: 4 };
    const tree = render(
      <Chip.Selectable
        hitSlop={6}
        onSelectedChange={jest.fn()}
        selected={false}
        style={{ transform: [translation] }}
        testID="selectable"
      >
        Search
      </Chip.Selectable>,
    );
    const chip = findByAccessibilityRole(tree, 'checkbox');

    expect(chip.props.testID).toBe('selectable');
    expect(chip.props.hitSlop).toBe(6);
    expect(StyleSheet.flatten(chip.props.style).transform).toEqual([translation, { scale: 1 }]);

    act(() => chip.props.onPressIn({}));
    expect(StyleSheet.flatten(chip.props.style).transform).toEqual([
      translation,
      { scale: pressMotion.subtleScale },
    ]);

    act(() => chip.props.onPressOut({}));
    expect(StyleSheet.flatten(chip.props.style).transform).toEqual([translation, { scale: 1 }]);
  });

  test('composes the function style on press and release and forwards caller events', () => {
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    const onSelectedChange = jest.fn();
    const tree = render(
      <Chip.Selectable
        className="min-h-11 bg-transparent"
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        onSelectedChange={onSelectedChange}
        selected={false}
        style={({ pressed }) => ({
          minWidth: pressed ? 48 : 44,
          transform: [{ translateX: pressed ? 4 : 0 }],
        })}
      >
        Web search
      </Chip.Selectable>,
    );
    const chip = findByAccessibilityRole(tree, 'checkbox');
    const event = { nativeEvent: {} };

    expect(StyleSheet.flatten(chip.props.style)).toEqual({
      minWidth: 44,
      transform: [{ translateX: 0 }, { scale: 1 }],
    });
    expect(chip.props.className.split(' ')).toEqual(
      expect.arrayContaining(['min-h-11', 'bg-transparent', 'active:bg-secondary-active']),
    );
    act(() => chip.props.onPressIn(event));
    expect(onPressIn).toHaveBeenCalledWith(event);
    expect(withTiming).toHaveBeenCalledWith(pressMotion.subtleScale, expect.any(Object));
    expect(StyleSheet.flatten(chip.props.style)).toEqual({
      minWidth: 48,
      transform: [{ translateX: 4 }, { scale: pressMotion.subtleScale }],
    });

    act(() => chip.props.onPressOut(event));
    expect(onPressOut).toHaveBeenCalledWith(event);
    expect(withSpring).toHaveBeenCalledWith(1, expect.any(Object));
    expect(StyleSheet.flatten(chip.props.style)).toEqual({
      minWidth: 44,
      transform: [{ translateX: 0 }, { scale: 1 }],
    });
    expect(onSelectedChange).not.toHaveBeenCalled();
  });

  test('resolves the function style for a chip forced into the pressed state', () => {
    const tree = render(
      <Chip.Selectable
        onSelectedChange={jest.fn()}
        selected={false}
        style={({ pressed }) => ({ minWidth: pressed ? 48 : 44 })}
        testOnly_pressed
      >
        Web search
      </Chip.Selectable>,
    );
    const chip = findByAccessibilityRole(tree, 'checkbox');

    expect(StyleSheet.flatten(chip.props.style).minWidth).toBe(48);
  });

  test('keeps tactile motion static without suppressing caller events under Reduce Motion', () => {
    mockReducedMotion = true;
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    const tree = render(
      <Chip.Selectable
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        onSelectedChange={jest.fn()}
        selected
      >
        Web search
      </Chip.Selectable>,
    );
    const chip = findByAccessibilityRole(tree, 'checkbox');
    act(() => {
      chip.props.onPressIn({});
      chip.props.onPressOut({});
    });
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
    expect(StyleSheet.flatten(chip.props.style).transform).toEqual([{ scale: 1 }]);
    expect(chip.props.className.split(' ')).toContain('active:bg-secondary-active');
    expect(withTiming).not.toHaveBeenCalled();
    expect(withSpring).not.toHaveBeenCalled();
  });

  test('gives a removable chip one dedicated accessible remove action', () => {
    const onRemove = jest.fn();
    const tree = render(
      <Chip.Removable
        onRemove={onRemove}
        removeAccessibilityLabel="Remove Web search"
        testID="removable"
      >
        Web search
      </Chip.Removable>,
    );
    const removeButton = findByAccessibilityRole(tree, 'button');
    const removable = tree.root
      .findAllByProps({ testID: 'removable' })
      .find((node) => typeof node.props.className === 'string');

    expect(removable?.props.className.split(' ')).toEqual(
      expect.arrayContaining(['border-border-selected', 'bg-secondary-active']),
    );
    expect(removeButton.props.accessibilityLabel).toBe('Remove Web search');
    expect(removeButton.props.accessibilityRole).toBe('button');

    act(() => removeButton.props.onPress());
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  test('disables both selectable and removable interactions', () => {
    const selectableTree = render(
      <Chip.Selectable disabled onSelectedChange={jest.fn()} selected={false} testOnly_pressed>
        Search
      </Chip.Selectable>,
    );
    const selectable = findByAccessibilityRole(selectableTree, 'checkbox');

    expect(selectable.props.disabled).toBe(true);
    expect(selectable.props.accessibilityState.disabled).toBe(true);
    const surfaceClasses = selectable.props.className.split(' ');
    expect(surfaceClasses).toContain('opacity-disabled');
    expect(surfaceClasses).not.toContain('active:bg-secondary-active');
    expect(surfaceClasses).not.toContain('bg-secondary-active');
    act(() => {
      selectable.props.onPressIn({});
      selectable.props.onPressOut({});
    });
    expect(withTiming).not.toHaveBeenCalled();
    expect(withSpring).not.toHaveBeenCalled();

    act(() => renderer?.unmount());
    renderer = undefined;

    const removableTree = render(
      <Chip.Removable disabled onRemove={jest.fn()} removeAccessibilityLabel="Remove Search">
        Search
      </Chip.Removable>,
    );
    const removeButton = findByAccessibilityRole(removableTree, 'button');

    expect(removeButton.props.disabled).toBe(true);
    expect(removeButton.props.accessibilityState.disabled).toBe(true);
  });

  test('clears pressed function-style state if disabled mid-press and lets caller className override active/opacity', () => {
    const style = ({ pressed }: { pressed: boolean }) => ({ minWidth: pressed ? 48 : 44 });
    const tree = render(
      <Chip.Selectable
        className="active:bg-primary opacity-100"
        onSelectedChange={jest.fn()}
        selected={false}
        style={style}
      >
        Search
      </Chip.Selectable>,
    );
    const chip = findByAccessibilityRole(tree, 'checkbox');
    expect(chip.props.className.split(' ')).toContain('active:bg-primary');
    expect(chip.props.className.split(' ')).not.toContain('active:bg-secondary-active');

    act(() => chip.props.onPressIn({}));
    expect(StyleSheet.flatten(findByAccessibilityRole(tree, 'checkbox').props.style).minWidth).toBe(
      48,
    );

    act(() => {
      tree.update(
        <Chip.Selectable
          className="active:bg-primary opacity-100"
          disabled
          onSelectedChange={jest.fn()}
          selected={false}
          style={style}
        >
          Search
        </Chip.Selectable>,
      );
    });
    expect(findByAccessibilityRole(tree, 'checkbox').props.className.split(' ')).toContain(
      'opacity-100',
    );

    // Re-enabling after a missed onPressOut must not leave pressed stuck true.
    act(() => {
      tree.update(
        <Chip.Selectable
          className="active:bg-primary opacity-100"
          disabled={false}
          onSelectedChange={jest.fn()}
          selected={false}
          style={style}
        >
          Search
        </Chip.Selectable>,
      );
    });
    expect(StyleSheet.flatten(findByAccessibilityRole(tree, 'checkbox').props.style).minWidth).toBe(
      44,
    );
  });
});
