import { Keyboard, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { spring } from '../../../motion';
import { AnchoredDrawer, type AnchoredDrawerProps } from '../index';

let mockReducedMotion = false;
const mockSharedRead = jest.fn();
const mockSharedWrite = jest.fn();
const mockWithSpring = jest.fn(
  (target: number, _config: object, _finish?: (finished: boolean) => void) => target,
);
const mockWithSequence = jest.fn((peak: number, _rest: number) => peak);

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (callback: () => void) => callback() }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'bezier', linear: 'linear' },
  ReduceMotion: { Never: 'never' },
  useAnimatedStyle: (readStyle: () => object) => readStyle,
  useSharedValue: (initial: unknown) =>
    jest.requireActual('react').useRef({
      value: initial,
      get() {
        mockSharedRead();
        return this.value;
      },
      set(next: unknown) {
        mockSharedWrite(next);
        this.value = next;
      },
    }).current,
  withSpring: (...args: Parameters<typeof mockWithSpring>) => mockWithSpring(...args),
  withSequence: (...args: Parameters<typeof mockWithSequence>) => mockWithSequence(...args),
}));

describe('AnchoredDrawer', () => {
  let renderer: ReactTestRenderer | undefined;

  function renderDrawer(props: Omit<AnchoredDrawerProps, 'children' | 'testID'>) {
    const drawer = (
      <AnchoredDrawer testID="drawer" {...props}>
        <Text>Form</Text>
      </AnchoredDrawer>
    );
    act(() => {
      if (renderer) renderer.update(drawer);
      else renderer = create(drawer);
    });
  }

  const clip = () =>
    renderer!.root.findAllByType(View).find((node) => node.props.testID === 'drawer')!;
  const body = () => renderer!.root.findAllByType(View).find((node) => node.props.onLayout)!;
  const measure = (height: number) =>
    act(() => body().props.onLayout({ nativeEvent: { layout: { height } } }));
  const finish = () => mockWithSpring.mock.calls.findLast(([, , callback]) => callback)![2]!;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('dismisses the keyboard once when the drawer closes', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    renderDrawer({ open: true });
    expect(dismiss).not.toHaveBeenCalled();
    renderDrawer({ open: false });
    renderDrawer({ open: false });
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps the keyboard on an initially closed mount', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    renderDrawer({ open: false });
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('keeps the keyboard when dismissal is disabled on close', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    renderDrawer({ open: true });
    renderDrawer({ open: false, dismissKeyboardOnClose: false });
    renderDrawer({ open: false, dismissKeyboardOnClose: true });
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('springs to measured height, releases to natural layout, and clips on close', () => {
    renderDrawer({ open: false });
    measure(72);
    expect(clip().props.style().height).toBe(0);

    renderDrawer({ open: true });
    expect(mockWithSpring).toHaveBeenCalledWith(
      72,
      { ...spring.settle, reduceMotion: 'never' },
      expect.any(Function),
    );
    expect(body().props.className).toContain('absolute');
    expect(clip().props.style().height).toBe(72);

    act(() => finish()(true));
    expect(body().props.className).toBeUndefined();
    expect(clip().props.style().height).toBe('auto');
    mockWithSpring.mockClear();
    measure(112);
    expect(clip().props.style().height).toBe('auto');
    expect(mockWithSpring).not.toHaveBeenCalled();

    jest.clearAllMocks();
    renderDrawer({ open: false });
    expect(mockSharedRead).not.toHaveBeenCalled();
    expect(mockSharedWrite).toHaveBeenNthCalledWith(1, 112);
    expect(mockWithSpring).toHaveBeenCalledWith(0, { ...spring.settle, reduceMotion: 'never' });
    expect(clip().props.style().height).toBe(0);
    expect(clip().props).toMatchObject({
      accessibilityElementsHidden: true,
      pointerEvents: 'none',
    });
    expect(body().props.style()).toMatchObject({
      opacity: 0,
      transform: [{ translateY: -8 }, { scale: 0.94 }],
    });
  });

  it('closes mid-opening without snapping to full height or accepting a stale completion', () => {
    renderDrawer({ open: true });
    mockWithSpring.mockReturnValueOnce(36);
    measure(72);
    expect(clip().props.style().height).toBe(36);
    const completeOpening = finish();
    jest.clearAllMocks();
    renderDrawer({ open: false });
    expect(mockSharedRead).not.toHaveBeenCalled();
    expect(mockSharedWrite).not.toHaveBeenCalledWith(72);
    act(() => completeOpening(true));
    expect(clip().props.style().height).toBe(0);
  });

  it('does not reset a partially closed drawer to a new content height', () => {
    renderDrawer({ open: true });
    measure(72);
    act(() => finish()(true));
    mockWithSpring.mockReturnValueOnce(36);
    renderDrawer({ open: false });
    expect(clip().props.style().height).toBe(36);

    jest.clearAllMocks();
    measure(96);
    expect(mockSharedRead).not.toHaveBeenCalled();
    expect(mockSharedWrite).not.toHaveBeenCalledWith(96);
    expect(clip().props.style().height).toBe(0);
  });

  it('nudges toward the selected anchor only when an open drawer gets a new key', () => {
    renderDrawer({ anchor: 'bottom', bounceKey: 1, open: false });
    renderDrawer({ anchor: 'bottom', bounceKey: 2, open: false });
    expect(body().props.style().transform[0]).toEqual({ translateY: 8 });
    renderDrawer({ anchor: 'bottom', bounceKey: 2, open: true });
    expect(mockWithSequence).not.toHaveBeenCalled();

    renderDrawer({ anchor: 'bottom', bounceKey: 3, open: true });
    expect(mockWithSequence).toHaveBeenCalledWith(1, 0);
    expect(body().props.style().transform[0]).toEqual({ translateY: 2 });
  });

  it('snaps both ways and suppresses emphasis with Reduce Motion', () => {
    mockReducedMotion = true;
    renderDrawer({ open: false, bounceKey: 1 });
    renderDrawer({ open: true, bounceKey: 2 });
    expect(clip().props.style().height).toBe('auto');
    const { opacity, transform } = body().props.style();
    expect(opacity).toBe(1);
    expect(transform[0].translateY).toBeCloseTo(0);
    expect(transform[1].scale).toBe(1);
    renderDrawer({ open: true, bounceKey: 3 });
    renderDrawer({ open: false, bounceKey: 3 });
    expect(clip().props.style().height).toBe(0);
    expect(mockWithSpring).not.toHaveBeenCalled();
    expect(mockWithSequence).not.toHaveBeenCalled();
  });
});
