import { View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DockedPanel } from '..';
import type { useDockedPanel } from '../use-docked-panel';

const mockUsePanelClip = jest.fn(() => ({ opacity: 1, transform: [] }));
const mockReactions: (() => void)[] = [];

jest.mock('@cherrystudio/app-icons/icons/box', () => () => null);
jest.mock('@ui/haptics', () => ({ haptics: { light: jest.fn() } }));
jest.mock('@ui/motion/use-breathing-opacity', () => ({
  useBreathingOpacity: () => ({ get: () => 1 }),
}));
jest.mock('@ui/components/background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: unknown }) => children,
}));
jest.mock('@ui/components/surface', () => ({
  Surface: ({ children }: { children?: unknown }) => children,
}));
jest.mock('@ui/components/typography/glyph', () => ({ Glyph: () => null }));
jest.mock('../use-panel-clip', () => ({
  usePanelClip: () => mockUsePanelClip(),
}));
jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => ({
      maxPointers() {
        return this;
      },
      minDistance() {
        return this;
      },
      onEnd() {
        return this;
      },
      onStart() {
        return this;
      },
      onUpdate() {
        return this;
      },
    }),
    Race: () => ({}),
    Tap: () => ({
      onEnd() {
        return this;
      },
      runOnJS() {
        return this;
      },
    }),
  },
  GestureDetector: ({ children }: { children?: unknown }) => children,
}));
jest.mock('react-native-keyboard-controller', () => ({
  useReanimatedKeyboardAnimation: () => ({
    height: { get: () => 0 },
    progress: { get: () => 0 },
  }),
}));
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => () => 0, linear: () => 0 },
    ReduceMotion: { System: 'system' },
    cancelAnimation: jest.fn(),
    useAnimatedReaction: <T,>(prepare: () => T, react: (value: T, previous: T | null) => void) => {
      const index = React.useRef<number | undefined>(undefined);
      const previous = React.useRef<T | null>(null);
      if (index.current === undefined) index.current = mockReactions.length;
      const evaluate = () => {
        const next = prepare();
        react(next, previous.current);
        previous.current = next;
      };
      mockReactions[index.current] = evaluate;
      React.useEffect(() => {
        evaluate();
      });
    },
    useAnimatedStyle: (factory: () => object) => factory(),
    useDerivedValue: (factory: () => unknown) => ({ get: factory }),
    useSharedValue: <T,>(initial: T) =>
      React.useRef({
        get() {
          return this.value;
        },
        set(next: T) {
          this.value = next;
        },
        value: initial,
      }).current,
    withSpring: (value: number) => value,
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));

function cell<T>(value: T): SharedValue<T> {
  return {
    value,
    get() {
      return this.value;
    },
    set(next: T) {
      this.value = next;
    },
  } as SharedValue<T>;
}

function makeController(overrides: Partial<ReturnType<typeof useDockedPanel>> = {}) {
  return {
    close: jest.fn(),
    isOpen: false,
    isVisible: false,
    open: jest.fn(),
    panelProgress: cell(0),
    popoverHeight: 200,
    reducedMotion: false,
    setPopoverHeight: jest.fn(),
    tuck: jest.fn(),
    wake: jest.fn(),
    wakeProgress: cell(0),
    ...overrides,
  } as ReturnType<typeof useDockedPanel>;
}

describe('DockedPanel performance contract', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockUsePanelClip.mockClear();
    mockReactions.length = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('uses GPU opacity with reaction-synced touch/a11y state and skips usePanelClip while closed', () => {
    const bottomAccessoryHeight = cell(100);
    const renderPanel = (controller = makeController({ isOpen: false, isVisible: false })) => (
      <DockedPanel
        active
        bottomAccessoryHeight={bottomAccessoryHeight}
        contentBottomInset={120}
        contentTopInset={80}
        controller={controller}
        handleHint="hint"
        handleLabel="label"
        hasTurnDirectory={false}
        keyboardOffset={0}
        onDockChange={jest.fn()}
      >
        <View testID="panel-content" />
      </DockedPanel>
    );

    act(() => {
      renderer = create(renderPanel());
    });

    const root = renderer!.root.findByProps({ pointerEvents: 'box-none' });
    act(() => root.props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } }));

    expect(mockUsePanelClip).not.toHaveBeenCalled();

    const findHandleWrap = () =>
      renderer!.root
        .findAllByType(View)
        .find(
          (node) => Array.isArray(node.props.style) && node.props.style[1]?.opacity !== undefined,
        )!;

    expect(findHandleWrap().props.style[1]).not.toHaveProperty('display');
    expect(findHandleWrap().props.style[1].opacity).toBe(1);
    expect(findHandleWrap().props.pointerEvents).toBe('auto');
    expect(findHandleWrap().props.accessibilityElementsHidden).toBe(false);
    expect(findHandleWrap().props.importantForAccessibility).toBe('auto');

    // Shrink available vertical space below HANDLE_HEIGHT: handle hides via opacity and disables touch/a11y.
    act(() => {
      bottomAccessoryHeight.set(760);
      mockReactions.forEach((run) => run());
    });
    expect(findHandleWrap().props.style[1].opacity).toBe(0);
    expect(findHandleWrap().props.pointerEvents).toBe('none');
    expect(findHandleWrap().props.accessibilityElementsHidden).toBe(true);
    expect(findHandleWrap().props.importantForAccessibility).toBe('no-hide-descendants');

    // Restoring available space brings opacity, touch, and accessibility back.
    act(() => {
      bottomAccessoryHeight.set(100);
      mockReactions.forEach((run) => run());
    });
    expect(findHandleWrap().props.style[1].opacity).toBe(1);
    expect(findHandleWrap().props.pointerEvents).toBe('auto');
    expect(findHandleWrap().props.accessibilityElementsHidden).toBe(false);
    expect(findHandleWrap().props.importantForAccessibility).toBe('auto');

    act(() => renderer!.update(renderPanel(makeController({ isOpen: true, isVisible: true }))));

    expect(mockUsePanelClip).toHaveBeenCalled();
  });
});
