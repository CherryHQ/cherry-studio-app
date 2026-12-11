import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { spring } from '../../../motion';
import { SlideToConfirm } from '../index';

type Pan = {
  enabled: boolean;
  onStart: () => void;
  onUpdate: (event: { translationX: number }) => void;
  onEnd: (event: { velocityX: number }, success: boolean) => void;
};

let mockReducedMotion = false;
const mockMedium = jest.fn();
const mockWithSpring = jest.fn((target: number, _config: object) => target);

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('../../../haptics', () => ({ haptics: { medium: () => mockMedium() } }));
jest.mock('../../../motion-preferences', () => ({ useLiveReducedMotion: () => mockReducedMotion }));
jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));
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
      };
    },
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { Never: 'never' },
  cancelAnimation: jest.fn(),
  clamp: (value: number, min: number, max: number) => Math.max(min, Math.min(value, max)),
  useAnimatedStyle: (readStyle: () => object) => readStyle,
  useDerivedValue: (readValue: () => number) => ({ get: readValue }),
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
  const onConfirm = jest.fn(() => expect(mockMedium).toHaveBeenCalledTimes(1));

  function renderSlider(disabled = false) {
    act(() => {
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

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
  });

  it('commits with one medium haptic on the threshold frame', () => {
    renderSlider();
    startDrag();
    act(() => pan().onUpdate({ translationX: 159 }));
    expect(thumb().props.style().transform).toEqual([{ translateX: 159 }]);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(mockMedium).not.toHaveBeenCalled();

    act(() => pan().onUpdate({ translationX: 160 }));
    expect(thumb().props.style().transform).toEqual([{ translateX: 200 }]);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    act(() => {
      pan().onUpdate({ translationX: 190 });
      pan().onEnd({ velocityX: 250 }, true);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(mockMedium).toHaveBeenCalledTimes(1);
  });

  it('springs back from an incomplete slide with release velocity', () => {
    renderSlider();
    startDrag();
    act(() => {
      pan().onUpdate({ translationX: 120 });
      pan().onEnd({ velocityX: -220 }, true);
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

  it('disables the drag and accessible activation', () => {
    renderSlider(true);
    expect(pan().enabled).toBe(false);
    expect(track().props.disabled).toBe(true);
    expect(track().props.accessibilityActions).toBeUndefined();
    expect(track().props.onAccessibilityAction).toBeUndefined();
    expect(track().props.onAccessibilityTap).toBeUndefined();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(mockMedium).not.toHaveBeenCalled();
  });

  it('exposes a localized button action with motion enabled', () => {
    renderSlider();
    expect(track().props).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: 'Confirm',
      accessibilityActions: [{ name: 'activate', label: 'Confirm' }],
    });
    expect(track().props.onPress).toBeUndefined();
    act(() => track().props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('uses a static tap target with Reduce Motion', () => {
    mockReducedMotion = true;
    renderSlider();
    expect(pan().enabled).toBe(false);
    expect(renderer!.root.findByType(Text).props.children).toBe('Confirm');
    act(() => track().props.onPress());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(mockWithSpring).not.toHaveBeenCalled();
  });
});
