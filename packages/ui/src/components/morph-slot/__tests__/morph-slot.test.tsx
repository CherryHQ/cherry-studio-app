import { AccessibilityInfo, Text } from 'react-native';
import Animated, { LayoutAnimationConfig, ReduceMotion } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration, easing, spring } from '../../../motion';
import { MorphSlot } from '../morph-slot';

jest.mock('react-native-reanimated', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: {
      View: (props: object) => createElement(View, props),
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    LayoutAnimationConfig: ({ children }: { children: React.ReactNode }) => children,
    ReduceMotion: { Never: 'never' },
    useReducedMotion: () => true,
    withSpring: (value: number, config: unknown) => ({ value, config }),
    withTiming: (value: number, config: unknown) => ({ value, config }),
  };
});

let renderer: ReactTestRenderer;

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  act(() => renderer?.unmount());
  jest.restoreAllMocks();
});

function slot(slotKey: string, label: string, animated?: boolean) {
  return (
    <MorphSlot animated={animated} slotKey={slotKey}>
      <Text>{label}</Text>
    </MorphSlot>
  );
}

function content() {
  return renderer.root.findByType(Animated.View);
}

test('mounts settled, preserves the same key and morphs only a replacement', async () => {
  const timingConfig = {
    duration: duration.fast,
    easing: easing.settle,
    reduceMotion: ReduceMotion.Never,
  };
  const springConfig = { ...spring.morph, reduceMotion: ReduceMotion.Never };
  await act(async () => {
    renderer = create(slot('send', 'Send'));
  });
  const boundary = renderer.root.findByType(LayoutAnimationConfig);
  expect(boundary.props.skipEntering).toBe(true);
  const send = content();
  expect(send.props.exiting()).toEqual({
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: { value: 0, config: timingConfig },
      transform: [{ scale: { value: 0.9, config: springConfig } }],
    },
  });

  act(() => renderer.update(slot('send', 'Send message')));
  expect(content()).toBe(send);

  act(() => renderer.update(slot('stop', 'Stop')));
  expect(renderer.root.findByType(LayoutAnimationConfig)).toBe(boundary);
  const stop = content();
  expect(stop).not.toBe(send);
  expect(stop.findByType(Text).props.children).toBe('Stop');
  expect(stop.props.entering()).toEqual({
    initialValues: { opacity: 0, transform: [{ scale: 0.9 }] },
    animations: {
      opacity: { value: 1, config: timingConfig },
      transform: [{ scale: { value: 1, config: springConfig } }],
    },
  });
});

test('swaps instantly when animation is disabled', async () => {
  await act(async () => {
    renderer = create(slot('send', 'Send'));
  });
  const boundary = renderer.root.findByType(LayoutAnimationConfig);
  expect(boundary.props.skipExiting).toBe(true);

  act(() => renderer.update(slot('stop', 'Stop', false)));

  expect(renderer.root.findByType(LayoutAnimationConfig)).not.toBe(boundary);
  expect(content().findByType(Text).props.children).toBe('Stop');
  expect(content().props.entering).toBeUndefined();
  expect(content().props.exiting).toBeUndefined();
});

test('swaps instantly after a live Reduce Motion change', async () => {
  const motionEvents: {
    addEventListener(name: 'reduceMotionChanged', change: (enabled: boolean) => void): unknown;
  } = AccessibilityInfo;
  const subscribe = jest.spyOn(motionEvents, 'addEventListener');
  await act(async () => {
    renderer = create(slot('send', 'Send'));
  });
  expect(content().props.exiting).toBeDefined();

  const onMotionChange = subscribe.mock.calls.find(
    ([event]) => event === 'reduceMotionChanged',
  )![1];
  act(() => onMotionChange(true));
  expect(content().props.exiting).toBeUndefined();

  act(() => renderer.update(slot('stop', 'Stop')));

  expect(content().findByType(Text).props.children).toBe('Stop');
  expect(content().props.entering).toBeUndefined();
  expect(content().props.exiting).toBeUndefined();

  act(() => onMotionChange(false));
  act(() => renderer.update(slot('send', 'Send')));
  expect(content().props.entering().animations.opacity.config.reduceMotion).toBe(
    ReduceMotion.Never,
  );
});
