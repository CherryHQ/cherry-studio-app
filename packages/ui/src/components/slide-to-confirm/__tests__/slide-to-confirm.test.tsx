import type { ReactNode } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SlideToConfirm } from '..';
import { spring } from '../../../motion/tokens';

type Pan = {
  enabled: boolean;
  onStart: () => void;
  onUpdate: (event: { translationX: number }) => void;
  onEnd: (event: { velocityX: number }, success: boolean) => void;
  onFinalize: () => void;
};

let mockReducedMotion = false;
const mockMedium = jest.fn();
const mockWithSpring = jest.fn(
  (target: number, _config: object, onFinish?: (finished: boolean) => void) => {
    onFinish?.(true);
    return target;
  },
);

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/check', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return (props: object) =>
    React.createElement(NativeView, { ...props, testID: 'slide-check-icon' });
});
jest.mock('@cherrystudio/app-icons/icons/circle-alert', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return (props: object) =>
    React.createElement(NativeView, { ...props, testID: 'slide-alert-icon' });
});
jest.mock('../../loading/spinner', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    Spinner: (props: object) =>
      React.createElement(NativeView, { ...props, testID: 'slide-spinner' }),
  };
});
jest.mock('../../../haptics', () => ({ haptics: { medium: () => mockMedium() } }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (callback: () => void) => callback() }));
jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children: ReactNode }) => children,
  Gesture: {
    Pan: () => {
      const handlers: Partial<Pan> = {};
      return {
        handlers,
        enabled(value: boolean) {
          handlers.enabled = value;
          return this;
        },
        activeOffsetX() {
          return this;
        },
        failOffsetY() {
          return this;
        },
        onStart(callback: Pan['onStart']) {
          handlers.onStart = callback;
          return this;
        },
        onUpdate(callback: Pan['onUpdate']) {
          handlers.onUpdate = callback;
          return this;
        },
        onEnd(callback: Pan['onEnd']) {
          handlers.onEnd = callback;
          return this;
        },
        onFinalize(callback: Pan['onFinalize']) {
          handlers.onFinalize = callback;
          return this;
        },
      };
    },
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  LayoutAnimationConfig: ({ children }: { children: ReactNode }) => children,
  ReduceMotion: { Never: 'never' },
  cancelAnimation: jest.fn(),
  clamp: (value: number, min: number, max: number) => Math.max(min, Math.min(value, max)),
  useAnimatedStyle: (readStyle: () => object) => readStyle,
  useDerivedValue: (readValue: () => number) => ({ get: readValue }),
  useReducedMotion: () => mockReducedMotion,
  withTiming: (target: number) => target,
  useSharedValue: (initial: unknown) =>
    jest.requireActual('react').useRef({
      value: initial,
      get() {
        return this.value;
      },
      set(next: unknown) {
        this.value = next;
      },
    }).current,
  withSpring: (...args: Parameters<typeof mockWithSpring>) => mockWithSpring(...args),
}));

describe('SlideToConfirm', () => {
  let renderer: ReactTestRenderer | undefined;
  const onConfirm = jest.fn(() => {
    expect(mockMedium).toHaveBeenCalledTimes(onConfirm.mock.calls.length);
  });

  async function renderSlider(disabled = false) {
    await act(async () => {
      renderer = create(
        <SlideToConfirm
          confirmAccessibilityLabel="Confirm"
          disabled={disabled}
          label="Slide to confirm"
          onConfirm={onConfirm}
        />,
      );
    });
  }

  const pan = (): Pan => renderer!.root.findByType(GestureDetector).props.gesture.handlers;
  const track = () => renderer!.root.findByType(GestureDetector).props.children;
  const thumb = () =>
    renderer!.root.findAllByType(View).find((node) => node.props.pointerEvents === 'none')!;
  const layout = (width: number) => ({ nativeEvent: { layout: { width } } });

  function startDrag() {
    act(() => {
      track().props.onLayout(layout(248));
      thumb().props.onLayout(layout(48));
      pan().onStart();
    });
  }

  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it('dispatches confirmation and one medium haptic on the first threshold crossing', async () => {
    await renderSlider();
    startDrag();
    act(() => pan().onUpdate({ translationX: 159 }));
    expect(thumb().props.style().transform[0]).toEqual({ translateX: 159 });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(mockMedium).not.toHaveBeenCalled();

    act(() => pan().onUpdate({ translationX: 160 }));
    expect(thumb().props.style().transform[0]).toEqual({ translateX: 200 });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    act(() => {
      pan().onUpdate({ translationX: 190 });
      pan().onEnd({ velocityX: 250 }, true);
      pan().onFinalize();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(mockMedium).toHaveBeenCalledTimes(1);
  });

  it('requires a new 80% drag when interrupted during a confirmed return', async () => {
    await renderSlider();
    startDrag();
    mockWithSpring.mockReturnValueOnce(155);
    act(() => {
      pan().onUpdate({ translationX: 160 });
      pan().onEnd({ velocityX: 0 }, true);
      pan().onFinalize();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(thumb().props.style().transform).toEqual([{ translateX: 155 }]);

    act(() => {
      pan().onStart();
      pan().onUpdate({ translationX: 10 });
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(thumb().props.style().transform[0]).toEqual({ translateX: 10 });
    act(() => pan().onUpdate({ translationX: 160 }));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('springs back from an incomplete slide with release velocity', async () => {
    await renderSlider();
    startDrag();
    act(() => {
      pan().onUpdate({ translationX: 120 });
      pan().onEnd({ velocityX: -220 }, true);
      pan().onFinalize();
    });
    expect(mockWithSpring).toHaveBeenCalledWith(0, {
      ...spring.settle,
      velocity: -220,
      overshootClamping: true,
      reduceMotion: 'never',
    });
    expect(thumb().props.style().transform).toEqual([{ translateX: 0 }]);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(mockMedium).not.toHaveBeenCalled();
  });

  it('disables the drag and accessible activation', async () => {
    await renderSlider(true);
    expect(pan().enabled).toBe(false);
    expect(track().props.disabled).toBe(true);
    expect(track().props.accessibilityActions).toBeUndefined();
    expect(track().props.onAccessibilityAction).toBeUndefined();
    expect(track().props.onAccessibilityTap).toBeUndefined();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(mockMedium).not.toHaveBeenCalled();
  });

  it('exposes a localized button action with motion enabled', async () => {
    await renderSlider();
    expect(track().props).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: 'Confirm',
      accessibilityActions: [{ name: 'activate', label: 'Confirm' }],
    });
    expect(track().props.onPress).toBeUndefined();
    act(() => track().props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'waits for live Reduce Motion before enabling taps with startup snapshot %s',
    async (initialReducedMotion) => {
      mockReducedMotion = initialReducedMotion;
      const read = Promise.withResolvers<boolean>();
      jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(read.promise);
      await renderSlider();
      expect(track().props.onPress).toBeUndefined();
      expect(pan().enabled).toBe(true);
      expect(renderer!.root.findByType(Text).props.children).toBe('Slide to confirm');
      act(() => track().props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
      expect(onConfirm).toHaveBeenCalledTimes(1);

      await act(async () => read.resolve(true));
      expect(pan().enabled).toBe(false);
      expect(renderer!.root.findByType(Text).props.children).toBe('Confirm');
      act(() => track().props.onPress());
      expect(onConfirm).toHaveBeenCalledTimes(2);
      expect(mockWithSpring).not.toHaveBeenCalled();
    },
  );

  it('keeps the slide when Reduce Motion was turned off after startup', async () => {
    mockReducedMotion = true;
    const read = Promise.withResolvers<boolean>();
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(read.promise);
    await renderSlider();
    expect(track().props.onPress).toBeUndefined();
    await act(async () => read.resolve(false));
    expect(track().props.onPress).toBeUndefined();
    expect(pan().enabled).toBe(true);
  });

  it('does not enable taps from a stale snapshot when the native read fails', async () => {
    mockReducedMotion = true;
    jest
      .mocked(AccessibilityInfo.isReduceMotionEnabled)
      .mockRejectedValue(new Error('Unavailable'));
    await renderSlider();
    expect(track().props.onPress).toBeUndefined();
    expect(pan().enabled).toBe(true);
  });

  it('exposes accurate accessibility labels, locks pending/success, and allows drag, tap, and a11y error retry', async () => {
    await act(async () => {
      renderer = create(
        <SlideToConfirm
          confirmAccessibilityLabel="Erase local cache"
          errorLabel="Slide to retry"
          label="Slide to confirm"
          onConfirm={onConfirm}
          pendingLabel="Applying..."
          retryAccessibilityLabel="Retry erasing local cache"
          state="pending"
          successLabel="Done"
        />,
      );
    });

    expect(pan().enabled).toBe(false);
    expect(track().props.disabled).toBe(true);
    expect(track().props.accessibilityLabel).toBe('Applying...');
    expect(track().props.accessibilityState).toEqual({ busy: true, disabled: true });
    expect(renderer!.root.findByType(Text).props.children).toBe('Applying...');
    expect(renderer!.root.findByProps({ testID: 'slide-spinner' })).toBeDefined();

    await act(async () => {
      renderer!.update(
        <SlideToConfirm
          confirmAccessibilityLabel="Erase local cache"
          errorLabel="Slide to retry"
          label="Slide to confirm"
          onConfirm={onConfirm}
          pendingLabel="Applying..."
          retryAccessibilityLabel="Retry erasing local cache"
          state="success"
          successLabel="Done"
        />,
      );
    });
    expect(pan().enabled).toBe(false);
    expect(track().props.disabled).toBe(true);
    expect(track().props.accessibilityLabel).toBe('Done');
    expect(track().props.accessibilityState).toEqual({ busy: false, disabled: true });
    expect(renderer!.root.findByType(Text).props.children).toBe('Done');
    expect(renderer!.root.findByProps({ testID: 'slide-check-icon' })).toBeDefined();

    await act(async () => {
      renderer!.update(
        <SlideToConfirm
          confirmAccessibilityLabel="Erase local cache"
          errorLabel="Slide to retry"
          label="Slide to confirm"
          onConfirm={onConfirm}
          pendingLabel="Applying..."
          retryAccessibilityLabel="Retry erasing local cache"
          state="error"
          successLabel="Done"
        />,
      );
    });
    expect(pan().enabled).toBe(true);
    expect(track().props.disabled).toBe(false);
    expect(track().props.accessibilityLabel).toBe('Retry erasing local cache');
    expect(track().props.accessibilityActions).toEqual([
      { name: 'activate', label: 'Retry erasing local cache' },
    ]);
    expect(track().props.accessibilityState).toEqual({ busy: false, disabled: false });
    expect(renderer!.root.findByType(Text).props.children).toBe('Slide to retry');
    expect(renderer!.root.findByProps({ testID: 'slide-alert-icon' })).toBeDefined();

    // Drag threshold retry fires confirmation once.
    startDrag();
    act(() => {
      pan().onUpdate({ translationX: 160 });
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);

    // Screen reader activation on error state triggers confirmation cleanly.
    act(() => {
      track().props.onAccessibilityAction();
    });
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('uses gesture-free retry label and press retry when Reduce Motion is enabled in error state', async () => {
    mockReducedMotion = true;
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);

    await act(async () => {
      renderer = create(
        <SlideToConfirm
          confirmAccessibilityLabel="Erase local cache"
          errorLabel="Slide to retry"
          label="Slide to confirm"
          onConfirm={onConfirm}
          pendingLabel="Applying..."
          retryAccessibilityLabel="Retry erasing local cache"
          state="error"
          successLabel="Done"
        />,
      );
    });

    expect(pan().enabled).toBe(false);
    expect(renderer!.root.findByType(Text).props.children).toBe('Retry erasing local cache');
    expect(track().props.accessibilityLabel).toBe('Retry erasing local cache');
    expect(typeof track().props.onPress).toBe('function');

    act(() => {
      track().props.onPress();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
