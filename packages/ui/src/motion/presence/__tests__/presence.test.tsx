import { duration, easing, spring } from '@ui/motion/tokens';
import { AccessibilityInfo, Text } from 'react-native';
import Animated, { ReduceMotion } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Presence } from '..';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { Never: 'never' },
  useReducedMotion: () => false,
  withSpring: (target: number, config: object) => ({ target, config }),
  withTiming: (target: number, config: object) => ({ target, config }),
}));

let renderer: ReactTestRenderer;

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
});

const timing = { duration: duration.fast, easing: easing.settle, reduceMotion: ReduceMotion.Never };

it('unmounts hidden content and uses an opacity-only transition by default', async () => {
  await act(async () => {
    renderer = create(
      <Presence visible={false}>
        <Text>Hidden</Text>
      </Presence>,
    );
  });
  expect(renderer.toJSON()).toBeNull();

  act(() => {
    renderer.update(
      <Presence className="gap-2" style={{ padding: 4 }} testID="notice">
        <Text>Visible</Text>
      </Presence>,
    );
  });
  const view = renderer.root.findByType(Animated.View);
  expect(view.props).toMatchObject({ className: 'gap-2', style: { padding: 4 }, testID: 'notice' });
  expect(view.findByType(Text).props.children).toBe('Visible');
  expect(view.props.entering()).toEqual({
    initialValues: { opacity: 0 },
    animations: { opacity: { target: 1, config: timing } },
  });
  expect(view.props.exiting()).toEqual({
    initialValues: { opacity: 1 },
    animations: { opacity: { target: 0, config: timing } },
  });

  act(() =>
    renderer.update(
      <Presence visible={false}>
        <Text>Hidden</Text>
      </Presence>,
    ),
  );
  expect(renderer.toJSON()).toBeNull();
});

it('adds the shared spring to both directions for fade-scale', async () => {
  await act(async () => {
    renderer = create(<Presence variant="fade-scale" />);
  });

  const { entering, exiting } = renderer.root.findByType(Animated.View).props;
  const config = { ...spring.morph, reduceMotion: ReduceMotion.Never };
  expect(entering()).toEqual({
    initialValues: { opacity: 0, transform: [{ scale: 0.9 }] },
    animations: {
      opacity: { target: 1, config: timing },
      transform: [{ scale: { target: 1, config } }],
    },
  });
  expect(exiting()).toEqual({
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: { target: 0, config: timing },
      transform: [{ scale: { target: 0.9, config } }],
    },
  });
});

it('keeps the same content static while the preference is pending or changes to reduced motion', async () => {
  const read = Promise.withResolvers<boolean>();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(read.promise);
  const events: {
    addEventListener(name: 'reduceMotionChanged', listener: (enabled: boolean) => void): unknown;
  } = AccessibilityInfo;
  const subscribe = jest.spyOn(events, 'addEventListener');
  act(() => {
    renderer = create(
      <Presence variant="fade-scale">
        <Text>Ready</Text>
      </Presence>,
    );
  });

  const view = renderer.root.findByType(Animated.View);
  const content = view.findByType(Text);
  expect(view.props.entering).toBeUndefined();
  expect(view.props.exiting).toBeUndefined();
  await act(async () => read.resolve(false));
  expect(view.props.entering).toBeDefined();
  expect(view.props.exiting).toBeDefined();

  const change = subscribe.mock.calls.find(([event]) => event === 'reduceMotionChanged')![1];
  act(() => change(true));
  expect(view.props.entering).toBeUndefined();
  expect(view.props.exiting).toBeUndefined();
  expect(renderer.root.findByType(Text)).toBe(content);
});
