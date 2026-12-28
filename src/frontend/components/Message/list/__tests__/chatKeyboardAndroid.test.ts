import { readFileSync } from 'node:fs';

type KeyboardFrame = { height: number; duration: number };
type KeyboardHandlers = Record<'onStart' | 'onMove' | 'onEnd', (frame: KeyboardFrame) => void>;
type Cell<T> = { value: T };
type Options = {
  inverted: boolean;
  keyboardLiftBehavior: 'never' | 'persistent';
  freeze: Cell<boolean>;
  offset: number;
  blankSpace: Cell<number>;
  extraContentPadding: Cell<number>;
};

let mockHandlers: KeyboardHandlers;
let mockInsetChanged: (current: number, previous: number) => void;
let mockScrollState: {
  offset: Cell<number>;
  layout: Cell<{ height: number }>;
  size: Cell<{ height: number }>;
};
const mockScrollTo = jest.fn();
let mockCapturedAnimatedProps: (() => Record<string, unknown>) | undefined;

jest.mock('react', () => ({
  __esModule: true,
  default: {
    createElement: (type: unknown, props: Record<string, unknown>, children: unknown) => ({
      type,
      props: { ...props, children },
    }),
  },
  forwardRef: (render: unknown) => render,
  useCallback: (callback: unknown) => callback,
  useEffect: () => undefined,
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: <T>(styles: T) => styles },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { createAnimatedComponent: (component: unknown) => component },
  runOnJS: (fn: unknown) => fn,
  scrollTo: (...args: unknown[]) => mockScrollTo(...args),
  useSharedValue: <T>(value: T) => ({ value }),
}));
jest.mock('react-native-keyboard-controller/lib/commonjs/bindings', () => ({
  ClippingScrollView: () => null,
}));
jest.mock('react-native-keyboard-controller/lib/commonjs/reanimated', () => ({
  useAnimatedProps: (factory: () => Record<string, unknown>) => {
    mockCapturedAnimatedProps = factory;
    return factory;
  },
  useAnimatedReaction: (_read: unknown, changed: typeof mockInsetChanged) => {
    mockInsetChanged = changed;
  },
  useDerivedValue: <T>(factory: () => T) => ({ value: factory() }),
}));
jest.mock('react-native-keyboard-controller/lib/commonjs/hooks', () => ({
  useKeyboardHandler: (handlers: KeyboardHandlers) => {
    mockHandlers = handlers;
  },
}));
jest.mock('react-native-keyboard-controller/lib/commonjs/components/hooks/useScrollState', () => ({
  __esModule: true,
  default: () => mockScrollState,
}));

// Exercise the installed Android algorithm with explicit frames and geometry.
// This does not simulate the native animation, scroll view, or layout scheduling.
const { useChatKeyboard: createKeyboardHarness } = jest.requireActual<{
  useChatKeyboard: (
    ref: object,
    options: Options,
  ) => { padding: Cell<number>; pinnedToEnd?: Cell<boolean> };
}>(
  'react-native-keyboard-controller/lib/commonjs/components/KeyboardChatScrollView/useChatKeyboard/index.js',
);
const { useExtraContentPadding: createInsetHarness } = jest.requireActual<{
  useExtraContentPadding: (options: object) => void;
}>(
  'react-native-keyboard-controller/lib/commonjs/components/KeyboardChatScrollView/useExtraContentPadding/index.js',
);

test('limits failed fling recovery to a new press inside Android ScrollView interception', () => {
  const view = readFileSync(
    'node_modules/react-native-keyboard-controller/android/src/main/java/com/reactnativekeyboardcontroller/views/ClippingScrollViewDecoratorView.kt',
    'utf8',
  );
  const dispatch = view
    .split('override fun dispatchTouchEvent')[1]
    .split('private fun dispatchScrollTouch')[0];
  expect(dispatch).toMatch(
    /event\.actionMasked != MotionEvent\.ACTION_DOWN \|\| scrollView !is ReactScrollView\) \{\s*return dispatchScrollTouch\(scrollView, event\)/,
  );
  expect(dispatch).toContain('catch (error: ArrayIndexOutOfBoundsException)');
  expect(dispatch).toContain(
    'frames[0].className != "android.widget.OverScroller\\$SplineOverScroller"',
  );
  expect(dispatch).toContain('frames[0].methodName != "update"');
  expect(dispatch).toContain('frames[1].methodName != "computeScrollOffset"');
  expect(dispatch).toContain('frames[2].className != "android.widget.ScrollView"');
  expect(dispatch).toContain('frames[3].className != ReactScrollView::class.java.name');
  expect(dispatch).toMatch(
    /frames\[3\].methodName != "onInterceptTouchEvent"\s*\) \{\s*throw error/,
  );
  expect(dispatch).toMatch(
    /event\.setLocation\(x, y\)\s*paddingScrollWorkaroundActive = false\s*scrollView\.abortAnimation\(\)/,
  );
});

describe('Android chat keyboard final range', () => {
  let options: Options;
  // Reanimated 4.7 UI refs expose the attached view on `value`; scrolls need one.
  const ref = { value: {} };

  beforeEach(() => {
    mockScrollTo.mockClear();
    mockScrollState = {
      offset: { value: 900 },
      layout: { value: { height: 600 } },
      size: { value: { height: 1_400 } },
    };
    options = {
      inverted: false,
      keyboardLiftBehavior: 'never',
      freeze: { value: false },
      offset: 0,
      blankSpace: { value: 0 },
      extraContentPadding: { value: 0 },
    };
  });

  function closeWithoutFinalMove() {
    const keyboard = createKeyboardHarness(ref, options);
    mockHandlers.onStart({ height: 300, duration: 200 });
    mockHandlers.onEnd({ height: 300, duration: 200 });
    mockHandlers.onStart({ height: 0, duration: 200 });
    // The last onMove still permits offset 900; only onEnd reports height 0.
    mockHandlers.onMove({ height: 100, duration: 200 });
    mockScrollTo.mockClear();
    mockHandlers.onEnd({ height: 0, duration: 200 });
    return keyboard;
  }

  test.each(['never', 'persistent'] as const)(
    'clamps a stale closing offset in %s mode',
    (mode) => {
      options.keyboardLiftBehavior = mode;
      const keyboard = closeWithoutFinalMove();
      expect(keyboard.padding.value).toBe(0);
      expect(mockScrollTo).toHaveBeenCalledWith(ref, 0, 800, false);
    },
  );

  test('preserves a valid reading position', () => {
    mockScrollState.offset.value = 450;
    closeWithoutFinalMove();
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  test.each([
    { blank: 80, extra: 20, end: 880 },
    { blank: 20, extra: 60, end: 860 },
  ])('retains legitimate bottom space: $blank / $extra', ({ blank, extra, end }) => {
    options.blankSpace.value = blank;
    options.extraContentPadding.value = extra;
    closeWithoutFinalMove();
    expect(mockScrollTo).toHaveBeenCalledWith(ref, 0, end, false);
  });

  test('does not move a frozen list', () => {
    options.freeze.value = true;
    closeWithoutFinalMove();
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  test.each([
    'src/components/KeyboardChatScrollView/useChatKeyboard/index.ts',
    'lib/module/components/KeyboardChatScrollView/useChatKeyboard/index.js',
  ])('keeps the final clamp in the Metro and ESM entry points: %s', (path) => {
    const source = readFileSync(
      `${process.cwd()}/node_modules/react-native-keyboard-controller/${path}`,
      'utf8',
    );
    const endHandler = source.split('onEnd:')[1];
    expect(endHandler).toContain('if (!inverted && closing.value)');
    expect(endHandler).toMatch(
      /clampScrollIfNeeded\(\s*effective,\s*Math.max\(blankSpace.value, effective \+ extraContentPadding.value\)/,
    );
  });
});

describe('Android keyboard with a growing composer', () => {
  const ref = { value: {} };
  let options: Options;

  beforeEach(() => {
    // The native view applies each command at once; only the hooks' own bookkeeping is under test.
    mockScrollTo.mockReset().mockImplementation((_ref: object, _x: number, y: number) => {
      mockScrollState.offset.value = y;
    });
    jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      });
    // Content 1,400 in a 600 viewport, resting at its end above a 100 compact composer.
    mockScrollState = {
      offset: { value: 900 },
      layout: { value: { height: 600 } },
      size: { value: { height: 1_400 } },
    };
    options = {
      inverted: false,
      keyboardLiftBehavior: 'persistent',
      freeze: { value: false },
      offset: 0,
      blankSpace: { value: 0 },
      extraContentPadding: { value: 100 },
    };
  });

  afterEach(() => jest.restoreAllMocks());

  function mountList() {
    const keyboard = createKeyboardHarness(ref, options);
    createInsetHarness({
      scrollViewRef: ref,
      extraContentPadding: options.extraContentPadding,
      keyboardPadding: keyboard.padding,
      keyboardPinnedToEnd: keyboard.pinnedToEnd,
      blankSpace: options.blankSpace,
      scroll: mockScrollState.offset,
      layout: mockScrollState.layout,
      size: mockScrollState.size,
      contentOffsetY: undefined,
      inverted: false,
      keyboardLiftBehavior: options.keyboardLiftBehavior,
      freeze: options.freeze,
    });
  }

  function growComposer(height: number) {
    const previous = options.extraContentPadding.value;
    options.extraContentPadding.value = height;
    mockInsetChanged(height, previous);
  }

  // Focus opens the keyboard while the composer morphs into its editing layout. A composer step
  // that lands after a keyboard frame is folded into the next one, so the list only moves forward.
  test.each(['keyboard first', 'composer first'] as const)(
    'keeps the end above the composer when both move in one frame (%s)',
    (order) => {
      mountList();
      mockHandlers.onStart({ height: 300, duration: 250 });
      const offsets: number[] = [];
      for (const [keyboard, composer] of [
        [60, 110],
        [120, 120],
        [180, 130],
        [240, 140],
        [300, 150],
      ]) {
        if (order === 'keyboard first') {
          mockHandlers.onMove({ height: keyboard, duration: 250 });
          growComposer(composer);
        } else {
          growComposer(composer);
          mockHandlers.onMove({ height: keyboard, duration: 250 });
          expect(mockScrollState.offset.value).toBe(800 + keyboard + composer);
        }
        offsets.push(mockScrollState.offset.value);
      }
      mockHandlers.onEnd({ height: 300, duration: 250 });
      offsets.push(mockScrollState.offset.value);
      expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
      expect(mockScrollState.offset.value).toBe(1_250);
    },
  );

  test('applies composer growth that lands after the last keyboard frame', () => {
    mountList();
    mockHandlers.onStart({ height: 300, duration: 250 });
    mockHandlers.onMove({ height: 300, duration: 250 });
    growComposer(150);
    mockHandlers.onEnd({ height: 300, duration: 250 });
    expect(mockScrollState.offset.value).toBe(1_250);
    growComposer(170);
    expect(mockScrollState.offset.value).toBe(1_270);
  });

  // Closing rewinds only the keyboard's share of the pinned open; the composer's growth is padding.
  test.each([
    ['keeps its editing height', 150, 'keyboard first'],
    ['shrinks with the keyboard', 100, 'keyboard first'],
    ['shrinks with the keyboard', 100, 'composer first'],
  ] as const)(
    'stays at the end on close while the composer %s (%s, %s)',
    (_case, closed, order) => {
      mountList();
      mockHandlers.onStart({ height: 300, duration: 250 });
      for (const [keyboard, composer] of [
        [150, 125],
        [300, 150],
      ]) {
        mockHandlers.onMove({ height: keyboard, duration: 250 });
        growComposer(composer);
      }
      mockHandlers.onEnd({ height: 300, duration: 250 });
      expect(mockScrollState.offset.value).toBe(1_250);

      mockHandlers.onStart({ height: 0, duration: 250 });
      for (const keyboard of [290, 200, 100, 0]) {
        const composer = closed + ((150 - closed) * keyboard) / 300;
        const resize = () => {
          if (composer !== options.extraContentPadding.value) growComposer(composer);
        };
        if (order === 'composer first') resize();
        mockHandlers.onMove({ height: keyboard, duration: 250 });
        if (order === 'keyboard first') resize();
        // The inset reaction scrolls by whole-pixel totals, as native offsets are.
        expect(Math.abs(mockScrollState.offset.value - (800 + keyboard + composer))).toBeLessThan(
          1,
        );
      }
      mockHandlers.onEnd({ height: 0, duration: 250 });
      // Whole-pixel rounding leaves at most half a point.
      expect(mockScrollState.offset.value).toBeCloseTo(800 + closed, 0);
    },
  );

  test('does not lift a short chat a second time when a reply arrives during dismissal', () => {
    // The viewport absorbs most of the keyboard. Only 17 points actually scrolled.
    mockScrollState.layout.value.height = 923;
    mockScrollState.size.value.height = 515;
    mockScrollState.offset.value = 0;
    options.extraContentPadding.value = 173;
    mountList();
    mockHandlers.onStart({ height: 252, duration: 285 });
    mockHandlers.onMove({ height: 252, duration: 285 });
    mockHandlers.onEnd({ height: 252, duration: 285 });
    expect(mockScrollState.offset.value).toBe(17);
    growComposer(223);
    expect(mockScrollState.offset.value).toBe(67);

    mockHandlers.onStart({ height: 0, duration: 285 });
    mockScrollState.size.value.height = 696;
    mockHandlers.onMove({ height: 252, duration: 285 });
    expect(mockScrollState.offset.value).toBe(67);
    mockHandlers.onMove({ height: 35, duration: 285 });
    expect(mockScrollState.offset.value).toBe(31);
    mockHandlers.onEnd({ height: 0, duration: 285 });
    expect(mockScrollState.offset.value).toBe(0);
  });

  test.each([
    [43, 4],
    [252, 40],
  ])(
    'does not replay an older composer offset after the keyboard reaches %i',
    (height, expected) => {
      mockScrollState.layout.value.height = 923;
      mockScrollState.size.value.height = 696;
      options.extraContentPadding.value = 223;
      mountList();
      mockHandlers.onStart({ height: 252, duration: 285 });
      mockHandlers.onEnd({ height: 252, duration: 285 });
      mockScrollState.offset.value = 75;
      mockHandlers.onStart({ height: 0, duration: 285 });

      // Android defers the composer update by one frame. A keyboard frame can arrive first.
      let applyInset!: FrameRequestCallback;
      jest.mocked(requestAnimationFrame).mockImplementationOnce((callback) => {
        applyInset = callback;
        return 0;
      });
      growComposer(188);
      mockHandlers.onMove({ height, duration: 285 });
      applyInset(0);
      expect(mockScrollState.offset.value).toBe(expected);
    },
  );

  test('leaves a reader in place', () => {
    mockScrollState.offset.value = 300;
    options.keyboardLiftBehavior = 'never';
    mountList();
    mockHandlers.onStart({ height: 300, duration: 250 });
    mockHandlers.onMove({ height: 300, duration: 250 });
    growComposer(150);
    mockHandlers.onEnd({ height: 300, duration: 250 });
    expect(mockScrollState.offset.value).toBe(300);
  });

  test.each([
    ['src/components/KeyboardChatScrollView', 'index.tsx', 'useChatKeyboard/index.ts'],
    ['lib/module/components/KeyboardChatScrollView', 'index.js', 'useChatKeyboard/index.js'],
  ])(
    'keeps the keyboard and inset guards in the Metro and ESM entry points: %s',
    (directory, view, keyboard) => {
      const read = (file: string) =>
        readFileSync(
          `${process.cwd()}/node_modules/react-native-keyboard-controller/${directory}/${file}`,
          'utf8',
        );
      expect(read(view)).toContain('keyboardPinnedToEnd: pinnedToEnd');
      expect(read(keyboard)).toMatch(/const target = pinnedToEnd\.value\s*\?/);
      expect(read(keyboard)).toContain('extraPaddingOnOpen.value = extraContentPadding.value');
      const inset = read(keyboard.replace('useChatKeyboard', 'useExtraContentPadding'));
      expect(inset).toContain('clampOnly && scroll.value <= target');
      expect(inset).toContain(
        '!inverted && keyboardLiftBehavior === "persistent" && effectiveDelta < 0',
      );
      expect(read(keyboard)).toMatch(
        /if \(keyboardLiftBehavior === "persistent" && closing\.value\) \{\s*clampScrollIfNeeded\(effective, actualTotalPadding\)/,
      );
    },
  );

  test.each([
    'src/components/ScrollViewWithBottomPadding/index.tsx',
    'lib/module/components/ScrollViewWithBottomPadding/index.js',
    'lib/commonjs/components/ScrollViewWithBottomPadding/index.js',
  ])('splits ScrollViewWithBottomPadding animatedProps by platform in %s', (file) => {
    const source = readFileSync(
      `${process.cwd()}/node_modules/react-native-keyboard-controller/${file}`,
      'utf8',
    );
    expect(source).toMatch(
      /if \(OS === "android"\) \{\s*return \{\s*contentInsetBottom: dynamic\.bottom,\s*contentInsetTop: dynamic\.top,?\s*\};\s*\}/,
    );
    expect(source).toMatch(/animatedProps[:=]\s*\{?OS === "android" \? animatedProps : undefined/);
    expect(source).toMatch(/animatedProps[:=]\s*\{?OS === "android" \? undefined : animatedProps/);
  });

  test('renders Android ScrollViewWithBottomPadding with animatedProps only on ReanimatedClippingScrollView', () => {
    mockCapturedAnimatedProps = undefined;
    const { default: ScrollViewWithBottomPadding } = jest.requireActual<{
      default: (
        props: Record<string, unknown>,
        ref: unknown,
      ) => {
        props: {
          animatedProps?: () => Record<string, unknown>;
          children: { props: { animatedProps?: unknown } };
        };
      };
    }>(
      'react-native-keyboard-controller/lib/commonjs/components/ScrollViewWithBottomPadding/index.js',
    );
    const mockScrollView = () => null;

    const element = ScrollViewWithBottomPadding(
      {
        ScrollViewComponent: mockScrollView,
        bottomPadding: { value: 180 },
        inverted: false,
        contentInset: { top: 8, bottom: 12, left: 0, right: 0 },
      },
      null,
    );

    expect(element.props.animatedProps).toBe(mockCapturedAnimatedProps);
    expect(element.props.children.props.animatedProps).toBeUndefined();
    expect(element.props.animatedProps?.()).toEqual({
      contentInsetBottom: 180,
      contentInsetTop: 0,
    });
  });
});
