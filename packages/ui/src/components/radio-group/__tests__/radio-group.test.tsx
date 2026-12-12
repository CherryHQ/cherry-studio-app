import { useState } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { RadioGroup } from '../radio-group';
import type { RadioGroupProps } from '../radio-group.types';

jest.mock('../../../haptics', () => ({ haptics: { selection: jest.fn() } }));

const modes = ['light', 'dark'] as const;
type Mode = (typeof modes)[number];

describe('RadioGroup', () => {
  let renderer: ReactTestRenderer;

  function render(element: React.ReactElement) {
    act(() => {
      renderer = create(element);
    });
  }

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.clearAllMocks();
  });

  it('infers the same literal choices for item content and selection', () => {
    const changes: Mode[] = [];
    render(
      <RadioGroup options={modes} value="light" onValueChange={(next) => changes.push(next)}>
        {(mode) => (
          <RadioGroup.Item<Mode> key={mode} value={mode} accessibilityLabel={mode}>
            {({ selected }) => <Text>{selected ? 'Selected' : mode}</Text>}
          </RadioGroup.Item>
        )}
      </RadioGroup>,
    );

    const items = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
    expect(items.map((item) => item.props.accessibilityState.checked)).toEqual([true, false]);
    act(() => items[1].props.onPress());
    expect(changes).toEqual(['dark']);
  });

  it('rejects out-of-group values and ignores a mismatched item at runtime', () => {
    const onValueChange = jest.fn<void, [Mode]>();
    const onlyLight = jest.fn<void, ['light']>();
    const props = {
      options: modes,
      value: 'light',
      onValueChange,
      children: (mode) => (
        <RadioGroup.Item<Mode>
          key={mode}
          accessibilityLabel={mode}
          // @ts-expect-error An item cannot supply an undeclared mode.
          value={mode === 'light' ? mode : 'system'}
        >
          {null}
        </RadioGroup.Item>
      ),
    } satisfies RadioGroupProps<Mode>;

    // @ts-expect-error The controlled value cannot widen the inferred options.
    void (<RadioGroup {...props} value="system" />);
    // @ts-expect-error The callback must handle every option, including dark.
    void (<RadioGroup {...props} onValueChange={onlyLight} />);
    // @ts-expect-error Explicit mode groups cannot include an unknown option.
    void (<RadioGroup<Mode> {...props} options={['light', 'system']} />);

    render(<RadioGroup {...props} />);
    const items = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
    act(() => items[1].props.onPress());
    expect(onValueChange).not.toHaveBeenCalled();
    expect(haptics.selection).not.toHaveBeenCalled();
  });

  it('reports a new choice once and reflects the controlled value in both radios', () => {
    const onChange = jest.fn();
    function Choices() {
      const [value, setValue] = useState(1);
      return (
        <RadioGroup
          accessibilityLabel="Choices"
          value={value}
          onValueChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        >
          <RadioGroup.Item value={1} accessibilityLabel="One">
            <Text>One</Text>
          </RadioGroup.Item>
          <RadioGroup.Item value={2} accessibilityLabel="Two">
            <Text>Two</Text>
          </RadioGroup.Item>
        </RadioGroup>
      );
    }

    render(<Choices />);
    const group = renderer.root.findByProps({ accessibilityRole: 'radiogroup' });
    expect(group.props.accessibilityLabel).toBe('Choices');
    const [first, second] = group.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
    expect(first.props).toMatchObject({
      accessibilityLabel: 'One',
      accessibilityRole: 'radio',
      accessibilityState: { checked: true },
    });
    expect(second.props).toMatchObject({
      accessibilityLabel: 'Two',
      accessibilityRole: 'radio',
      accessibilityState: { checked: false },
    });

    act(() => second.props.onPress());
    expect(onChange).toHaveBeenCalledWith(2);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(first.props.accessibilityState.checked).toBe(false);
    expect(second.props.accessibilityState.checked).toBe(true);

    act(() => second.props.onPress());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'shares item state with custom content when group disabled is %s',
    (disabled) => {
      const onChange = jest.fn();
      const selectedContent = jest.fn(() => null);
      const disabledContent = jest.fn(() => null);
      render(
        <RadioGroup disabled={disabled} value="a" onValueChange={onChange}>
          <RadioGroup.Item value="a" accessibilityLabel="A">
            {selectedContent}
          </RadioGroup.Item>
          <RadioGroup.Item disabled value="b" accessibilityLabel="B">
            {disabledContent}
          </RadioGroup.Item>
          <RadioGroup.Item value="c" accessibilityLabel="C">
            <Text>C</Text>
          </RadioGroup.Item>
        </RadioGroup>,
      );
      const items = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
      expect(selectedContent).toHaveBeenLastCalledWith({ selected: true, disabled });
      expect(disabledContent).toHaveBeenLastCalledWith({ selected: false, disabled: true });
      expect(items.map((item) => item.props.disabled)).toEqual([disabled, true, disabled]);
      expect(items.map((item) => item.props.accessibilityState.disabled)).toEqual([
        disabled,
        true,
        disabled,
      ]);
      for (const item of items.filter((item) => item.props.disabled)) {
        act(() => item.props.onPress());
      }
      expect(onChange).not.toHaveBeenCalled();
      expect(haptics.selection).not.toHaveBeenCalled();
    },
  );

  it('requires a group for an item', () => {
    expect(() =>
      render(
        <RadioGroup.Item value="a" accessibilityLabel="A">
          {null}
        </RadioGroup.Item>,
      ),
    ).toThrow('RadioGroup.Item must be used within a RadioGroup.');
  });
});
