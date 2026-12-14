import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MorphSlot } from '../../morph-slot/morph-slot';
import { TactilePressable, type TactilePressableProps } from '../tactile-pressable';

const mockWithTiming = jest.fn((value: number) => value);
const mockWithSpring = jest.fn((value: number) => value);

jest.mock('heroui-native/utils', () => ({ cn: jest.requireActual('tailwind-merge').twMerge }));

jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    LayoutAnimationConfig: ({ children }: { children: React.ReactNode }) => children,
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (read: () => { transform: unknown }) => ({
      get transform() {
        return read().transform;
      },
    }),
    useReducedMotion: () => false,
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

async function render({ children = <Text>Open</Text>, ...props }: TactilePressableProps) {
  await act(async () => {
    renderer = create(
      <TactilePressable {...props} testID="target">
        {children}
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

test('preserves the content rotation while the pressed surface scales', async () => {
  const pressable = await render({
    contentStyle: { transform: [{ rotate: '45deg' }] },
    scaleTo: 0.95,
  });

  act(() => pressable.props.onPressIn({ nativeEvent: {} }));
  const transforms = pressable
    .findAllByType(View)
    .flatMap((view) => StyleSheet.flatten(view.props.style)?.transform ?? []);
  expect(transforms).toEqual([{ scale: 0.95 }, { rotate: '45deg' }]);
});

test('disables the native press target and its tactile feedback', async () => {
  const pressable = await render({ disabled: true, onPress: jest.fn() });
  const target = pressable.findAllByType(View)[0]!;

  expect(target.props.accessibilityState.disabled).toBe(true);
  expect(target.props.onStartShouldSetResponder()).toBe(false);
  act(() => pressable.props.onPressIn({ nativeEvent: {} }));
  expect(mockWithTiming).not.toHaveBeenCalled();
});

test('shares one native motion preference read with a nested MorphSlot', async () => {
  await render({
    children: (
      <MorphSlot slotKey="open">
        <Text>Open</Text>
      </MorphSlot>
    ),
  });
  expect(AccessibilityInfo.isReduceMotionEnabled).toHaveBeenCalledTimes(1);
});

test('keeps static feedback and press callbacks when Reduce Motion disables scaling', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  const onPressIn = jest.fn();
  const onPressOut = jest.fn();
  const pressable = await render({ onPressIn, onPressOut });
  const event = { nativeEvent: {} };

  expect(pressable.props.className).toContain('active:opacity-80');
  act(() => {
    pressable.props.onPressIn(event);
    pressable.props.onPressOut(event);
  });

  expect(onPressIn).toHaveBeenCalledWith(event);
  expect(onPressOut).toHaveBeenCalledWith(event);
  expect(mockWithTiming).not.toHaveBeenCalled();
  expect(mockWithSpring).not.toHaveBeenCalled();
});

test('lets the caller override the default pressed opacity', async () => {
  const pressable = await render({ className: 'p-2 active:opacity-60' });
  expect(pressable.props.className).toBe('p-2 active:opacity-60');
});

test('leaves pressed feedback to a render function', async () => {
  const pressable = await render({
    children: ({ pressed }) => <Text>{pressed ? 'Pressed' : 'Open'}</Text>,
    className: 'p-2',
    testOnly_pressed: true,
  });

  expect(pressable.findByType(Text).props.children).toBe('Pressed');
  expect(pressable.props.className).toBe('p-2');
});
