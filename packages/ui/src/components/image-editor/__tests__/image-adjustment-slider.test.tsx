import type { ReactNode } from 'react';
import { GestureDetector } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ImageAdjustmentSlider } from '../image-adjustment-slider';

jest.mock('react-native-gesture-handler', () => {
  function build() {
    const handlers: Record<string, unknown> = {};
    const gesture = new Proxy(
      {},
      {
        get: (_, name: string) =>
          name === 'handlers'
            ? handlers
            : (arg: unknown) => {
                handlers[name] = arg;
                return gesture;
              },
      },
    );
    return gesture;
  }
  return {
    Gesture: { Pan: build, Tap: build, Race: (pan: object, tap: object) => ({ pan, tap }) },
    GestureDetector: ({ children }: { children: ReactNode }) => children,
  };
});

const onPreview = jest.fn();
const onCommit = jest.fn();
const onCancel = jest.fn();
let renderer: ReactTestRenderer;
const slider = (value = 0, disabled = false, commit = onCommit) => (
  <ImageAdjustmentSlider
    label="Angle"
    unit="°"
    value={value}
    disabled={disabled}
    decreaseLabel="Decrease"
    increaseLabel="Increase"
    zeroLabel="Reset"
    onPreview={onPreview}
    onCommit={commit}
    onCancel={onCancel}
  />
);
const track = () => renderer.root.findByType(GestureDetector).props.children.props;
const gesture = () => renderer.root.findByType(GestureDetector).props.gesture;
const pan = () => gesture().pan.handlers;
const tap = () => gesture().tap.handlers;
const measure = () => act(() => track().onLayout({ nativeEvent: { layout: { width: 196 } } }));
const move = (translationX: number, translationY = 0, numberOfPointers = 1) =>
  pan().onUpdate({ translationX, translationY, numberOfPointers });
const adjust = (actionName: string) =>
  track().onAccessibilityAction({ nativeEvent: { actionName } });

beforeEach(() => {
  jest.clearAllMocks();
  act(() => {
    renderer = create(slider());
  });
});
afterEach(() => act(() => renderer.unmount()));

it('keeps the thumb grab offset and accumulated displacement through preview renders', () => {
  expect(pan().enabled).toBe(false);
  measure();
  expect(pan()).toMatchObject({ enabled: true, runOnJS: true, minDistance: 0 });
  pan().onBegin({ x: 118 });
  tap().onFinalize({}, false);
  move(20, 24);
  const updatedCommit = jest.fn();
  act(() => renderer.update(slider(10, false, updatedCommit)));
  move(20);
  move(40);
  expect(onPreview.mock.calls).toEqual([[0], [10], [20]]);
  expect(onCommit).not.toHaveBeenCalled();
  pan().onFinalize({}, true);
  expect(updatedCommit.mock.calls).toEqual([[20]]);
  expect(onCancel).not.toHaveBeenCalled();
});

it.each([true, false])(
  'commits a stationary track press once (pan finishes first: %s)',
  (panFirst) => {
    measure();
    pan().onBegin({ x: 158 });
    expect(onPreview).toHaveBeenCalledWith(30);
    if (panFirst) pan().onFinalize({}, false);
    tap().onFinalize({}, true);
    if (!panFirst) pan().onFinalize({}, false);
    expect(onCommit.mock.calls).toEqual([[30]]);
    expect(onCancel).not.toHaveBeenCalled();
  },
);

it('clamps both ends and commits only the last preview', () => {
  measure();
  pan().onBegin({ x: 0 });
  move(250);
  pan().onFinalize({}, true);
  tap().onFinalize({}, false);
  expect(onPreview.mock.calls).toEqual([[-45], [45]]);
  expect(onCommit.mock.calls).toEqual([[45]]);
});

it.each([
  ['vertical drift', () => move(20, -25)],
  ['second finger', () => pan().onTouchesDown({ numberOfTouches: 2 })],
  ['multiple pointers', () => move(30, 0, 2)],
  ['native cancellation', () => pan().onFinalize({}, false)],
  ['disabled during drag', () => act(() => renderer.update(slider(0, true)))],
] as const)('rolls back once and ignores release after %s', (_, cancel) => {
  measure();
  pan().onBegin({ x: 98 });
  tap().onFinalize({}, false);
  cancel();
  move(30);
  pan().onFinalize({}, true);
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onPreview).toHaveBeenCalledTimes(1);
  expect(onCommit).not.toHaveBeenCalled();
});

it('disables both recognizers and accessibility changes', () => {
  measure();
  act(() => renderer.update(slider(12, true)));
  expect(pan().enabled).toBe(false);
  expect(tap().enabled).toBe(false);
  expect(track().accessibilityState.disabled).toBe(true);
  pan().onBegin({ x: 10 });
  adjust('increment');
  adjust('decrement');
  tap().onFinalize({}, true);
  expect(onPreview).not.toHaveBeenCalled();
  expect(onCommit).not.toHaveBeenCalled();
});

it('exposes the range and commits accessible steps without starting a preview', () => {
  act(() => renderer.update(slider(45)));
  expect(track()).toMatchObject({
    accessibilityRole: 'adjustable',
    accessibilityValue: { min: -45, max: 45, now: 45, text: '45°' },
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
  });
  adjust('increment');
  adjust('decrement');
  act(() => renderer.update(slider(-45)));
  adjust('increment');
  adjust('decrement');
  expect(onCommit.mock.calls).toEqual([[45], [44], [-44], [-45]]);
  expect(onPreview).not.toHaveBeenCalled();
});
