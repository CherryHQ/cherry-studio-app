import type { ComponentType, ReactNode } from 'react';
import { Platform, View } from 'react-native';
import type {
  LongPressGesture,
  LongPressGestureConfig,
  NativeGestureConfig,
  PressableProps,
} from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

// Exercise the installed Pressable and its real state machine. Only the native
// recognizers are replaced, so we can replay UP before the delayed final result.
let mockTouch: LongPressGestureConfig;
let mockButton: NativeGestureConfig;
let mockScreenReaderEnabled = false;

jest.mock('react-native-gesture-handler/src/v3/hooks', () => ({
  useHoverGesture: (config: object) => config,
  useLongPressGesture: (config: LongPressGestureConfig) => {
    mockTouch = config;
    return config;
  },
  useNativeGesture: (config: NativeGestureConfig) => {
    mockButton = config;
    return config;
  },
  useSimultaneousGestures: (...gestures: object[]) => gestures,
}));

jest.mock('react-native-gesture-handler/src/v3/detectors', () => ({
  GestureDetector: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('react-native-gesture-handler/src/v3/components/GestureButtons', () => ({
  PureNativeButton: jest.requireActual('react-native').View,
}));

jest.mock('react-native-gesture-handler/src/handlers/PressabilityDebugView', () => ({
  PressabilityDebugView: () => null,
}));

jest.mock('react-native-gesture-handler/src/useIsScreenReaderEnabled', () => ({
  useIsScreenReaderEnabled: () => mockScreenReaderEnabled,
}));

// Load the real implementation at runtime without type-checking upstream source
// against the app's ambient types. Its public props still check our test inputs.
const StatefulPressable = jest.requireActual<{
  default: ComponentType<PressableProps>;
}>('react-native-gesture-handler/src/v3/components/StatefulPressable').default;
const { PointerType } = jest.requireActual<
  typeof import('react-native-gesture-handler/src/PointerType')
>('react-native-gesture-handler/src/PointerType');

const dependency = { handlerTag: 1 } as LongPressGesture;
const touch = { id: 1, x: 20, y: 20, absoluteX: 20, absoluteY: 20 };
const touchEvent = { allTouches: [touch], changedTouches: [touch], handlerTag: 2 };

describe('Android context-menu Pressable event ordering', () => {
  let renderer: ReactTestRenderer;
  const onPress = jest.fn();
  const onPressIn = jest.fn();
  const onPressOut = jest.fn();

  function mount(withDependency = true, hitSlop?: number) {
    act(() => {
      renderer = create(
        <StatefulPressable
          hitSlop={hitSlop}
          onPress={onPress}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          requireToFail={withDependency ? dependency : undefined}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
          testID="row"
        />,
      );
    });
    act(() => {
      renderer.root.findByType(View).props.onLayout({
        nativeEvent: { layout: { width: 200, height: 48 } },
      });
    });
  }

  function down() {
    act(() => {
      mockButton.onBegin?.({} as never);
      mockTouch.onTouchesDown?.(touchEvent as never);
    });
  }

  function up() {
    act(() => mockTouch.onTouchesUp?.(touchEvent as never));
  }

  function cancelTouches(
    recognizer: LongPressGestureConfig | NativeGestureConfig,
    pointerType = PointerType.MOUSE,
    override?: Partial<typeof touchEvent>,
  ) {
    act(() => recognizer.onTouchesCancel?.({ ...touchEvent, ...override, pointerType } as never));
  }

  function finalize(canceled = false) {
    act(() => mockButton.onFinalize?.({ canceled } as never));
  }

  function opacity() {
    return renderer.root.findByType(View).props.style[1].opacity;
  }

  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockScreenReaderEnabled = false;
    jest.clearAllMocks();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    jest.restoreAllMocks();
  });

  it('keeps pressed feedback and delivers one tap when dependency failure arrives after UP', () => {
    mount();
    down();
    expect(opacity()).toBe(0.5);
    expect(onPressIn).toHaveBeenCalledTimes(1);
    up();
    expect(onPress).not.toHaveBeenCalled();
    finalize();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
    expect(opacity()).toBe(1);
    finalize();
    up();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('delivers an Android mouse click after the inner long press cancels', () => {
    mount();
    down();
    cancelTouches(mockTouch);
    finalize();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
    expect(opacity()).toBe(1);

    down();
    expect(opacity()).toBe(0.5);
    cancelTouches(mockTouch);
    finalize();
    expect(onPress).toHaveBeenCalledTimes(2);
    expect(onPressOut).toHaveBeenCalledTimes(2);
    expect(opacity()).toBe(1);
  });

  it.each([
    { path: 'button touch cancel', buttonCancels: true, pressOutCount: 1 },
    { path: 'canceled finalize alone', buttonCancels: false, pressOutCount: 0 },
  ])(
    'cancels an Android mouse click through $path and rearms',
    ({ buttonCancels, pressOutCount }) => {
      mount();
      down();
      cancelTouches(mockTouch);
      expect(opacity()).toBe(0.5);
      if (buttonCancels) cancelTouches(mockButton);
      finalize(true);
      expect(onPress).not.toHaveBeenCalled();
      expect(onPressOut).toHaveBeenCalledTimes(pressOutCount);
      expect(opacity()).toBe(1);

      down();
      expect(opacity()).toBe(0.5);
      cancelTouches(mockTouch);
      finalize();
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(onPressOut).toHaveBeenCalledTimes(pressOutCount + 1);
      expect(opacity()).toBe(1);
    },
  );

  it.each([
    {
      label: 'outside bounds',
      hitSlop: undefined,
      override: { changedTouches: [{ id: 1, x: 300, y: 20, absoluteX: 300, absoluteY: 20 }] },
    },
    {
      label: 'empty changedTouches',
      hitSlop: 10,
      override: { changedTouches: [] },
    },
  ])(
    'cancels an Android mouse press when inner cancel has $label and rearms',
    ({ hitSlop, override }) => {
      mount(true, hitSlop);
      down();
      expect(opacity()).toBe(0.5);
      cancelTouches(mockTouch, PointerType.MOUSE, override);
      finalize();
      expect(onPress).not.toHaveBeenCalled();
      expect(onPressOut).toHaveBeenCalledTimes(1);
      expect(opacity()).toBe(1);

      down();
      expect(opacity()).toBe(0.5);
      cancelTouches(mockTouch);
      finalize();
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(onPressOut).toHaveBeenCalledTimes(2);
      expect(opacity()).toBe(1);
    },
  );

  it.each([
    { input: 'touch', pointerType: PointerType.TOUCH, withDependency: true },
    { input: 'stylus', pointerType: PointerType.STYLUS, withDependency: true },
    {
      input: 'mouse without a failure dependency',
      pointerType: PointerType.MOUSE,
      withDependency: false,
    },
  ])(
    'keeps the inner cancel effective for $input and rearms',
    ({ pointerType, withDependency }) => {
      mount(withDependency);
      down();
      expect(opacity()).toBe(0.5);
      cancelTouches(mockTouch, pointerType);
      finalize();
      expect(onPress).not.toHaveBeenCalled();
      expect(onPressOut).toHaveBeenCalledTimes(1);
      expect(opacity()).toBe(1);

      down();
      expect(opacity()).toBe(0.5);
      finalize();
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(onPressOut).toHaveBeenCalledTimes(2);
      expect(opacity()).toBe(1);
    },
  );

  it.each(['before UP', 'after UP'])('does not navigate when long press wins %s', (order) => {
    mount();
    down();
    if (order === 'after UP') up();
    finalize(true);
    if (order === 'before UP') up();
    expect(onPress).not.toHaveBeenCalled();
    expect(opacity()).toBe(1);
    down();
    up();
    finalize();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each(['touch', 'button'])(
    'cancels scrolling through the %s recognizer and rearms',
    (source) => {
      mount();
      down();
      act(() => {
        const recognizer = source === 'touch' ? mockTouch : mockButton;
        recognizer.onTouchesCancel?.(touchEvent as never);
      });
      up();
      finalize();
      expect(onPress).not.toHaveBeenCalled();
      expect(onPressOut).toHaveBeenCalledTimes(1);
      expect(opacity()).toBe(1);
      down();
      up();
      finalize();
      expect(onPress).toHaveBeenCalledTimes(1);
    },
  );

  it('retains the ordinary Android release fallback without a failure dependency', () => {
    mount(false);
    down();
    up();
    finalize();
    expect(onPress).not.toHaveBeenCalled();
    down();
    finalize();
    up();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('retains accessibility activation without touch callbacks', () => {
    mockScreenReaderEnabled = true;
    mount();
    act(() => mockButton.onBegin?.({} as never));
    finalize();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(opacity()).toBe(1);
  });
});
