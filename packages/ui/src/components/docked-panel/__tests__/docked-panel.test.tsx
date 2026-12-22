import { View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DockedPanel } from '../docked-panel';
import type { useDockedPanel } from '../use-docked-panel';

const mockUsePanelClip = jest.fn(() => ({ opacity: 1, transform: [] }));

jest.mock('@cherrystudio/app-icons/icons/box', () => () => null);
jest.mock('../../../haptics', () => ({ haptics: { light: jest.fn() } }));
jest.mock('../../../motion/use-breathing-opacity', () => ({
  useBreathingOpacity: () => ({ get: () => 1 }),
}));
jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: unknown }) => children,
}));
jest.mock('../../surface', () => ({
  Surface: ({ children }: { children?: unknown }) => children,
}));
jest.mock('../../typography/glyph', () => ({ Glyph: () => null }));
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
    cancelAnimation: jest.fn(),
    useAnimatedReaction: jest.fn(),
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
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));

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
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('uses GPU opacity instead of display layout animation on the handle and skips usePanelClip while closed', () => {
    const controller = makeController({ isOpen: false, isVisible: false });
    act(() => {
      renderer = create(
        <DockedPanel
          active
          bottomAccessoryHeight={cell(100)}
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
        </DockedPanel>,
      );
    });

    const root = renderer!.root.findByProps({ pointerEvents: 'box-none' });
    act(() => root.props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } }));

    expect(mockUsePanelClip).not.toHaveBeenCalled();

    const handleWrap = renderer!.root
      .findAllByType(View)
      .find(
        (node) => Array.isArray(node.props.style) && node.props.style[1]?.opacity !== undefined,
      );
    expect(handleWrap).toBeDefined();
    expect(handleWrap!.props.style[1]).not.toHaveProperty('display');
    expect(handleWrap!.props.style[1].opacity).toBe(1);

    act(() =>
      renderer!.update(
        <DockedPanel
          active
          bottomAccessoryHeight={cell(100)}
          contentBottomInset={120}
          contentTopInset={80}
          controller={makeController({ isOpen: true, isVisible: true })}
          handleHint="hint"
          handleLabel="label"
          hasTurnDirectory={false}
          keyboardOffset={0}
          onDockChange={jest.fn()}
        >
          <View testID="panel-content" />
        </DockedPanel>,
      ),
    );

    expect(mockUsePanelClip).toHaveBeenCalled();
  });
});
