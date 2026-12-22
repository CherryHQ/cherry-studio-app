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

  it.each([null, undefined])(
    'accepts a first choice from %s without allowing deselection by default',
    (initial) => {
      const changes: Mode[] = [];
      render(
        <RadioGroup options={modes} value={initial} onValueChange={(next) => changes.push(next)}>
          {(mode) => (
            <RadioGroup.Item key={mode} value={mode} accessibilityLabel={mode}>
              {null}
            </RadioGroup.Item>
          )}
        </RadioGroup>,
      );
      const [item] = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
      expect(item.props.accessibilityState.checked).toBe(false);
      act(() => item.props.onPress());
      expect(changes).toEqual(['light']);
      expect(haptics.selection).toHaveBeenCalledTimes(1);
    },
  );

  it.each([null, undefined])('rejects a first choice from %s without options', (initial) => {
    const onValueChange = jest.fn<void, [string]>();
    render(
      // @ts-expect-error An empty group needs options to validate the first choice.
      <RadioGroup value={initial} onValueChange={onValueChange}>
        <RadioGroup.Item value={1} accessibilityLabel="One">
          {null}
        </RadioGroup.Item>
      </RadioGroup>,
    );
    act(() => renderer.root.findByProps({ accessibilityRole: 'radio' }).props.onPress());
    expect(onValueChange).not.toHaveBeenCalled();
    expect(haptics.selection).not.toHaveBeenCalled();
  });

  it('infers strings without options and ignores numeric items', () => {
    const changes: string[] = [];
    render(
      <RadioGroup value="light" onValueChange={(next) => changes.push(next)}>
        <RadioGroup.Item value={1} accessibilityLabel="One">
          {null}
        </RadioGroup.Item>
        <RadioGroup.Item value="dark" accessibilityLabel="Dark">
          {null}
        </RadioGroup.Item>
      </RadioGroup>,
    );
    const items = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
    act(() => items[0].props.onPress());
    act(() => items[1].props.onPress());
    expect(changes).toEqual(['dark']);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
  });

  it('requires options for deselection even with a non-empty value', () => {
    const onValueChange = jest.fn<void, [string | undefined]>();
    const props = {
      value: 'light',
      onValueChange,
      children: (
        <RadioGroup.Item value="light" accessibilityLabel="Light">
          {null}
        </RadioGroup.Item>
      ),
    } satisfies RadioGroupProps<string>;
    // @ts-expect-error Clearing the selection would leave no value to validate against.
    render(<RadioGroup {...props} allowDeselect />);
    act(() => renderer.root.findByProps({ accessibilityRole: 'radio' }).props.onPress());
    expect(onValueChange).not.toHaveBeenCalled();
    expect(haptics.selection).not.toHaveBeenCalled();
  });

  it('clears a controlled choice only when enabled, with one haptic per change', () => {
    const changes: (Mode | undefined)[] = [];
    function Choices() {
      const [value, setValue] = useState<Mode | undefined>();
      return (
        <RadioGroup
          allowDeselect
          options={modes}
          value={value}
          onValueChange={(next) => {
            changes.push(next);
            setValue(next);
          }}
        >
          {(mode) => (
            <RadioGroup.Item<Mode> key={mode} value={mode} accessibilityLabel={mode}>
              {null}
            </RadioGroup.Item>
          )}
        </RadioGroup>
      );
    }

    render(<Choices />);
    const items = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
    const checked = () => items.map((item) => item.props.accessibilityState.checked);
    expect(checked()).toEqual([false, false]);
    act(() => items[0].props.onPress());
    expect(checked()).toEqual([true, false]);
    act(() => items[0].props.onPress());
    expect(checked()).toEqual([false, false]);
    act(() => items[1].props.onPress());
    expect(checked()).toEqual([false, true]);
    expect(changes).toEqual(['light', undefined, 'dark']);
    expect(haptics.selection).toHaveBeenCalledTimes(3);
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

    // @ts-expect-error A deselectable group must be able to report undefined.
    void (<RadioGroup {...props} allowDeselect />);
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

  describe('RadioGroup.Segments', () => {
    const segmentOptions = [
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ] as const;

    it('matches segmented pill geometry, touch target expansion, and selection behavior', () => {
      const onChange = jest.fn();
      render(
        <RadioGroup.Segments
          accessibilityLabel="Theme"
          options={segmentOptions}
          value="light"
          onValueChange={onChange}
        />,
      );

      const group = renderer.root.findByProps({ accessibilityRole: 'radiogroup' });
      expect(group.props.className).toContain('rounded-full');
      expect(group.props.className).not.toContain('opacity-40');

      const items = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
      expect(items).toHaveLength(2);
      expect(items[0].props.hitSlop).toEqual({ bottom: 6, top: 6 });

      const views = items.map((item) => {
        const inner = item.findByType(Text).parent;
        if (!inner) throw new Error('Expected inner pill View');
        return inner;
      });
      expect(views[0].props.className).toContain('min-h-8');
      expect(views[0].props.className).toContain('bg-card');
      expect(views[0].props.className).toContain('dark:bg-secondary-active');
      expect(views[1].props.className).not.toContain('bg-card');

      act(() => items[1].props.onPress());
      expect(onChange).toHaveBeenCalledWith('dark');
    });

    it('supports allowDeselect and disabled opacity-40', () => {
      const onChange = jest.fn();
      render(
        <RadioGroup.Segments
          accessibilityLabel="Mode"
          allowDeselect
          disabled
          options={segmentOptions}
          value="light"
          onValueChange={onChange}
        />,
      );

      const group = renderer.root.findByProps({ accessibilityRole: 'radiogroup' });
      expect(group.props.className).toContain('opacity-40');

      const items = renderer.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
      act(() => items[0].props.onPress());
      expect(onChange).not.toHaveBeenCalled();

      act(() =>
        renderer.update(
          <RadioGroup.Segments
            accessibilityLabel="Mode"
            allowDeselect
            options={segmentOptions}
            value="light"
            onValueChange={onChange}
          />,
        ),
      );

      act(() => items[0].props.onPress());
      expect(onChange).toHaveBeenCalledWith(undefined);
    });
  });
});
