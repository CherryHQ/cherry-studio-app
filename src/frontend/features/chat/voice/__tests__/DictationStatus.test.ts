import { ActivityDot } from '@cherrystudio/ui/components';
import { ambientMotion, easing } from '@cherrystudio/ui/motion';
import { createElement } from 'react';
import { AccessibilityInfo, AppState, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DictationStatus, formatElapsed } from '../DictationStatus';

let mockReducedMotion = false;
const mockWithTiming = jest.fn((target: number, _config: object) => target);
const mockWithRepeat = jest.fn((target: number, _count: number, _reverse: boolean) => target);
const mockCancelAnimation = jest.fn();
const mockSetOpacity = jest.fn();

jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  const { Easing, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing,
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (read: () => object) => read(),
    useReducedMotion: () => mockReducedMotion,
    useSharedValue: (value: number) =>
      useState(() => ({ get: () => value, set: mockSetOpacity }))[0],
    withTiming: (target: number, config: object) => mockWithTiming(target, config),
    withRepeat: (target: number, count: number, reverse: boolean) =>
      mockWithRepeat(target, count, reverse),
    cancelAnimation: (value: unknown) => mockCancelAnimation(value),
  };
});

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const initialAppState = AppState.currentState;

beforeEach(() => {
  jest.clearAllMocks();
  mockReducedMotion = false;
  AppState.currentState = 'active';
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  AppState.currentState = initialAppState;
  jest.restoreAllMocks();
});

let renderer: ReactTestRenderer | undefined;

function renderListening() {
  act(() => {
    renderer = create(createElement(DictationStatus, { state: 'listening' }));
  });
  return renderer!;
}

test('shows recording time as minutes and seconds', () => {
  expect(formatElapsed(0)).toBe('0:00');
  expect(formatElapsed(12_900)).toBe('0:12');
  expect(formatElapsed(600_000)).toBe('10:00');
});

test('renders elapsed time with muted-foreground (>=4.5:1 WCAG contrast) instead of foreground-tertiary', () => {
  const status = renderListening();
  const elapsedText = status.root
    .findAllByType('Text' as never)
    .find(
      (node) =>
        typeof node.props.className === 'string' && node.props.className.includes('tabular-nums'),
    );
  expect(elapsedText).toBeTruthy();
  expect(elapsedText!.props.className).toContain('text-muted-foreground');
  expect(elapsedText!.props.className).not.toContain('text-foreground-tertiary');
});

test.each([false, true])(
  'keeps the recording dot fully visible until the native read reports Reduce Motion is %p',
  async (enabled) => {
    const read = Promise.withResolvers<boolean>();
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(read.promise);
    const status = renderListening();

    expect(status.root.findByType(ActivityDot.Recording).findByType(View).props.style).toEqual({
      opacity: 1,
    });
    expect(mockSetOpacity.mock.calls).toEqual([[1]]);
    expect(mockWithRepeat).not.toHaveBeenCalled();

    await act(async () => read.resolve(enabled));
    if (enabled) {
      expect(mockSetOpacity).toHaveBeenLastCalledWith(1);
      expect(mockWithRepeat).not.toHaveBeenCalled();
    } else {
      expect(mockSetOpacity.mock.calls).toEqual([[1], [1], [0.45]]);
      expect(mockWithTiming).toHaveBeenCalledWith(0.45, {
        duration: ambientMotion.pulseDuration / 2,
        easing: easing.inOut,
      });
      expect(mockWithRepeat).toHaveBeenCalledWith(0.45, -1, true);
    }
  },
);

test('follows live Reduce Motion changes while listening and cancels the loop when transcribing', async () => {
  const read = Promise.withResolvers<boolean>();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(read.promise);
  const subscribe = jest
    .spyOn(
      AccessibilityInfo as {
        addEventListener(
          event: 'reduceMotionChanged',
          listener: (enabled: boolean) => void,
        ): { remove(): void };
      },
      'addEventListener',
    )
    .mockReturnValue({ remove: jest.fn() });
  const status = renderListening();
  const [event, changeReduceMotion] = subscribe.mock.calls[0];
  expect(event).toBe('reduceMotionChanged');

  act(() => changeReduceMotion(false));
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);

  mockCancelAnimation.mockClear();
  act(() => changeReduceMotion(true));
  expect(mockCancelAnimation).toHaveBeenCalledTimes(1);
  expect(mockSetOpacity).toHaveBeenLastCalledWith(1);
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);
  expect(status.root.findByType(ActivityDot.Recording)).toBeTruthy();

  await act(async () => read.resolve(false));
  expect(mockWithRepeat).toHaveBeenCalledTimes(1);

  act(() => changeReduceMotion(false));
  expect(mockWithRepeat).toHaveBeenCalledTimes(2);
  mockCancelAnimation.mockClear();
  act(() => status.update(createElement(DictationStatus, { state: 'finishing' })));
  expect(mockCancelAnimation).toHaveBeenCalledTimes(1);
  expect(status.root.findAllByType(ActivityDot.Recording)).toHaveLength(0);
  expect(status.root.findByProps({ children: 'voice.dictation.transcribing' })).toBeDefined();
});

test.each([false, true])(
  'uses the startup setting (%p) for the recording dot when the native read is unavailable',
  (enabled) => {
    mockReducedMotion = enabled;
    const descriptor = Object.getOwnPropertyDescriptor(AccessibilityInfo, 'isReduceMotionEnabled')!;
    Object.defineProperty(AccessibilityInfo, 'isReduceMotionEnabled', { value: undefined });
    try {
      renderListening();
      expect(mockSetOpacity.mock.calls).toEqual(enabled ? [[1]] : [[1], [0.45]]);
      expect(mockWithRepeat).toHaveBeenCalledTimes(enabled ? 0 : 1);
    } finally {
      Object.defineProperty(AccessibilityInfo, 'isReduceMotionEnabled', descriptor);
    }
  },
);
