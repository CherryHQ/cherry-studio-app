import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { Stepper } from '../stepper';

jest.mock('../../../haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@cherrystudio/app-icons/icons/minus', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/plus', () => () => null);

test.each([
  { value: 1, disabled: 'Less', enabled: 'More', expected: 3 },
  { value: 3, disabled: 'More', enabled: 'Less', expected: 1 },
])(
  'stays silent at $value and clamps the opposite step to $expected',
  ({ value, disabled, enabled, expected }) => {
    jest.mocked(haptics.selection).mockClear();
    const onValueChange = jest.fn();
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <Stepper
          decreaseLabel="Less"
          increaseLabel="More"
          min={1}
          max={3}
          onValueChange={onValueChange}
          step={4}
          value={value}
        />,
      );
    });
    const button = (accessibilityLabel: string) =>
      renderer.root.findByProps({ accessibilityLabel, accessibilityRole: 'button' });
    expect(button(disabled).props.accessibilityState.disabled).toBe(true);
    act(() => button(disabled).props.onPress());
    expect(onValueChange).not.toHaveBeenCalled();
    expect(haptics.selection).not.toHaveBeenCalled();
    expect(button(enabled).props.accessibilityState.disabled).toBe(false);
    act(() => button(enabled).props.onPress());
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(expected);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  },
);
