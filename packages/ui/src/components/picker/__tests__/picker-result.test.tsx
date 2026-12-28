import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Picker } from '..';

jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);

it('marks a choice waiting for fresh results as disabled for touch and accessibility', () => {
  let tree!: ReactTestRenderer;
  try {
    act(() => {
      tree = create(
        <Picker.Choice disabled icon={null} label="Sample" onPress={jest.fn()} selected={false} />,
      );
    });
    const button = tree.root.findByProps({ accessibilityLabel: 'Sample' });
    expect(button.props.disabled).toBe(true);
    expect(button.props.onPress).toBeUndefined();
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, selected: false });
  } finally {
    act(() => tree?.unmount());
  }
});

describe('Picker.Result press surface geometry', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('uses an inset rounded-xl continuous highlight with default contentInset and trailing rail clearance', () => {
    act(() => {
      renderer = create(
        <Picker.Result
          accessibilityLabel="Claude"
          contentInset="default"
          density="default"
          disabled={false}
          label="Claude"
          multiple={false}
          onPress={jest.fn()}
          selected
          trailingInset={36}
        />,
      );
    });

    const pressable = renderer!.root.find(
      (node) =>
        node.props.accessibilityLabel === 'Claude' && typeof node.props.children === 'function',
    );
    expect(pressable.props.className).toContain('px-2 py-0.5');
    expect(pressable.props.style).toEqual({ paddingRight: 24 });

    const restingSurface = pressable.props.children({ pressed: false });
    const restingClasses = String(restingSurface.props.className).split(/\s+/);
    expect(restingClasses).toContain('rounded-xl');
    expect(restingClasses).toContain('border-continuous');
    expect(restingClasses).toContain('bg-secondary');
    expect(restingClasses).not.toContain('bg-secondary-active');
    expect(restingSurface.props.style).toEqual({ paddingRight: 12 });

    const pressedSurface = pressable.props.children({ pressed: true });
    const pressedClasses = String(pressedSurface.props.className).split(/\s+/);
    expect(pressedClasses).toContain('rounded-xl');
    expect(pressedClasses).toContain('border-continuous');
    expect(pressedClasses).toContain('bg-secondary-active');
    expect(pressedSurface.props.style).toEqual({ paddingRight: 12 });
  });

  it('keeps embedded contentInset="none" rows flush with zero added horizontal padding while preserving trailingInset', () => {
    act(() => {
      renderer = create(
        <Picker.Result
          accessibilityLabel="Gemini"
          contentInset="none"
          density="compact"
          disabled={false}
          label="Gemini"
          multiple={false}
          onPress={jest.fn()}
          selected={false}
          trailingInset={28}
        />,
      );
    });

    const pressable = renderer!.root.find(
      (node) =>
        node.props.accessibilityLabel === 'Gemini' && typeof node.props.children === 'function',
    );
    expect(pressable.props.className).toContain('py-0.5');
    expect(pressable.props.className).not.toContain('px-2');
    expect(pressable.props.style).toBeUndefined();

    const pressedSurface = pressable.props.children({ pressed: true });
    const pressedClasses = String(pressedSurface.props.className).split(/\s+/);
    expect(pressedClasses).toContain('rounded-xl');
    expect(pressedClasses).toContain('border-continuous');
    expect(pressedClasses).toContain('bg-secondary-active');
    expect(pressedClasses).not.toContain('px-2');
    expect(pressedClasses).not.toContain('px-3');
    expect(pressedSurface.props.className).not.toContain('-mx-');
    expect(pressedSurface.props.style).toEqual({ paddingRight: 28 });
  });

  it('preserves explicit small trailingInset values below the 8px default list inset', () => {
    act(() => {
      renderer = create(
        <Picker.Result
          accessibilityLabel="Compact trailing"
          contentInset="default"
          density="default"
          disabled={false}
          label="Compact trailing"
          multiple={false}
          onPress={jest.fn()}
          selected={false}
          trailingInset={4}
        />,
      );
    });

    const pressable = renderer!.root.find(
      (node) =>
        node.props?.accessibilityLabel === 'Compact trailing' &&
        typeof node.props?.children === 'function',
    );
    expect(pressable.props.style).toEqual({ paddingRight: 4 });

    const pressedSurface = pressable.props.children({ pressed: true });
    expect(pressedSurface.props.style).toEqual({ paddingRight: 0 });
  });
});
