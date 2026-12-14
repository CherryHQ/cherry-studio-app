import { Pressable } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { Stepper } from '../stepper';

jest.mock('../../../haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@cherrystudio/app-icons/icons/minus', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/plus', () => () => null);

test('clamps a partial step and stays silent at the lower bound', () => {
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
        value={1}
      />,
    );
  });
  const [less, more] = renderer.root.findAllByType(Pressable);
  expect(less!.props.accessibilityState.disabled).toBe(true);
  act(() => less!.props.onPress());
  expect(onValueChange).not.toHaveBeenCalled();
  expect(haptics.selection).not.toHaveBeenCalled();
  act(() => more!.props.onPress());
  expect(onValueChange).toHaveBeenCalledWith(3);
  expect(haptics.selection).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});
