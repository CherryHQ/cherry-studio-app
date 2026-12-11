import { AccessibilityInfo, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TactilePressable, type TactilePressableProps } from '../tactile-pressable';

const mockWithTiming = jest.fn((value: number) => value);
const mockWithSpring = jest.fn((value: number) => value);

jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (read: () => object) => read(),
    useSharedValue(initialValue: number) {
      const value = useRef(initialValue);
      return useRef({ get: () => value.current, set: (next: number) => (value.current = next) })
        .current;
    },
    withSpring: (value: number) => mockWithSpring(value),
    withTiming: (value: number) => mockWithTiming(value),
  };
});

let renderer: ReactTestRenderer;

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  jest.clearAllMocks();
});

afterEach(() => {
  act(() => renderer?.unmount());
  jest.restoreAllMocks();
});

async function render(props: TactilePressableProps) {
  await act(async () => {
    renderer = create(
      <TactilePressable {...props} testID="target">
        <Text>Open</Text>
      </TactilePressable>,
    );
  });
  return renderer.root.findAll(
    (node) => node.type !== TactilePressable && node.props.testID === 'target',
  )[0]!;
}

test('scales the inner surface and delegates both press events', async () => {
  const onPressIn = jest.fn();
  const onPressOut = jest.fn();
  const pressable = await render({ onPressIn, onPressOut, scaleTo: 0.95 });
  const pressIn = { nativeEvent: {} };
  const pressOut = { nativeEvent: {} };

  act(() => pressable.props.onPressIn(pressIn));
  expect(mockWithTiming).toHaveBeenCalledWith(0.95);
  expect(onPressIn).toHaveBeenCalledWith(pressIn);

  act(() => pressable.props.onPressOut(pressOut));
  expect(mockWithSpring).toHaveBeenCalledWith(1);
  expect(onPressOut).toHaveBeenCalledWith(pressOut);
});

test('disables the native press target and its tactile feedback', async () => {
  const pressable = await render({ disabled: true, onPress: jest.fn() });
  const target = pressable.findAllByType(View)[0]!;

  expect(target.props.accessibilityState.disabled).toBe(true);
  expect(target.props.onStartShouldSetResponder()).toBe(false);
  act(() => pressable.props.onPressIn({ nativeEvent: {} }));
  expect(mockWithTiming).not.toHaveBeenCalled();
});

test('keeps press callbacks active when Reduce Motion disables scaling', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  const onPressIn = jest.fn();
  const onPressOut = jest.fn();
  const pressable = await render({ onPressIn, onPressOut });
  const event = { nativeEvent: {} };

  act(() => {
    pressable.props.onPressIn(event);
    pressable.props.onPressOut(event);
  });

  expect(onPressIn).toHaveBeenCalledWith(event);
  expect(onPressOut).toHaveBeenCalledWith(event);
  expect(mockWithTiming).not.toHaveBeenCalled();
  expect(mockWithSpring).not.toHaveBeenCalled();
});
