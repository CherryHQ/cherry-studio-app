import { useLayoutEffect } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration, easing } from '../../../motion';
import {
  ComposerExpansion,
  ComposerExpansionBackground,
  useComposerExpansion,
} from '../components/composer-expansion';

const mockDismissKeyboard = jest.fn();
const mockTransitions: {
  complete?: (finished: boolean) => void;
  config?: unknown;
  target: number;
}[] = [];
const mockReactions: (() => void)[] = [];
let mockKeyboardVisible = false;
let mockKeyboardHeight = 0;
let mockKeyboardProgress = 0;
let expansion: NonNullable<ReturnType<typeof useComposerExpansion>>;

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));

jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: {
    isVisible: () => mockKeyboardVisible,
    dismiss: () => mockDismissKeyboard(),
  },
  useReanimatedKeyboardAnimation: () => ({
    height: { get: () => mockKeyboardHeight },
    progress: { get: () => mockKeyboardProgress },
  }),
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: () => void) => callback(),
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => 'settle' },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { System: 'system' },
    interpolate: (value: number, [inStart, inEnd]: number[], [outStart, outEnd]: number[]) => {
      const ratio =
        inEnd === inStart ? 0 : Math.min(1, Math.max(0, (value - inStart) / (inEnd - inStart)));
      return outStart + (outEnd - outStart) * ratio;
    },
    useAnimatedStyle: (factory: () => object) => factory(),
    useAnimatedRef: () => React.useRef(null),
    useSharedValue: (initial: unknown) =>
      React.useRef({
        current: initial,
        get() {
          return this.current;
        },
        set(next: unknown) {
          this.current = typeof next === 'function' ? next(this.current) : next;
        },
      }).current,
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
      evaluate();
    },
    useDerivedValue: (factory: () => number) => ({ get: factory }),
    withTiming: (target: number, config: unknown, complete?: (finished: boolean) => void) => {
      mockTransitions.push({ target, config, complete });
      return target;
    },
  };
});

function Probe() {
  const current = useComposerExpansion()!;
  useLayoutEffect(() => {
    expansion = current;
  });
  return null;
}

describe('Composer expansion', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    mockTransitions.length = 0;
    mockReactions.length = 0;
    mockKeyboardVisible = false;
    mockKeyboardHeight = 0;
    mockKeyboardProgress = 0;
    mockDismissKeyboard.mockClear();
    act(() => {
      renderer = create(
        <ComposerExpansion>
          <Probe />
        </ComposerExpansion>,
      );
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    jest.restoreAllMocks();
  });

  it('ignores a closing completion that arrives after the user reopens the editor', () => {
    act(() => expansion.actions.expand());
    act(() => expansion.actions.collapse());
    const closing = mockTransitions.findLast((transition) => transition.target === 0)!;

    act(() => expansion.actions.expand());
    act(() => closing.complete?.(true));

    expect(expansion.state).toEqual({ isExpanded: true, isPresented: true });
  });

  it('uses an unhurried sheet expand cadence and crisp collapse cadence with Reduce Motion support', () => {
    act(() => expansion.actions.expand());
    expect(mockTransitions.at(-1)).toMatchObject({
      target: 1,
      config: { duration: duration.slow, easing: easing.sheet, reduceMotion: 'system' },
    });

    act(() => expansion.actions.collapse());
    expect(mockTransitions.at(-1)).toMatchObject({
      target: 0,
      config: { duration: duration.base, easing: easing.inOut, reduceMotion: 'system' },
    });
  });

  it('can close an expansion before its first render has committed', () => {
    act(() => {
      expansion.actions.expand();
      expansion.actions.collapse();
    });
    expect(mockTransitions.at(-1)?.target).toBe(0);
    act(() => mockTransitions.at(-1)?.complete?.(true));
    expect(expansion.state).toEqual({ isExpanded: false, isPresented: false });
  });

  it('computes fixed expanded height below topInset, GPU slide offsets, and keyboard flight deltas', () => {
    act(() => {
      renderer.unmount();
      renderer = create(
        <ComposerExpansion topInset={100}>
          <Probe />
        </ComposerExpansion>,
      );
    });

    act(() => {
      renderer.root.findByType(View).props.onLayout({ nativeEvent: { layout: { height: 844 } } });
      expansion.meta.compactDockHeight.set(180);
      expansion.meta.extraBottomOffset.set(30);
    });
    expect(expansion.meta.extraHeight.get()).toBe(0);
    expect(expansion.meta.sheetOffset.get()).toBe(0);
    expect(expansion.meta.keyboardFlightDelta.get()).toBe(0);

    act(() => expansion.actions.expand());
    // availableHeight = 844 - (100 + 12) = 732; compactDockHeight = 180 (includes 30pt extraBottomOffset).
    // extraHeight stays fixed at 732 - 180 = 552 regardless of progress.
    expect(expansion.meta.extraHeight.get()).toBe(552);
    // When mock progress jumps immediately to 1, sheetOffset settles at 0.
    expect(expansion.meta.sheetOffset.get()).toBe(0);

    // Mid-flight at progress = 0: sheetOffset aligns expanded sheet top with compact top.
    expansion.meta.progress.set(0);
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.sheetOffset.get()).toBe(552);

    // Mid-flight at progress = 0.5: sheetOffset interpolates linearly without changing extraHeight.
    expansion.meta.progress.set(0.5);
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.sheetOffset.get()).toBe(276);

    // Live keyboard opening holds full-height extraHeight mid-flight and tracks GPU keyboardFlightDelta,
    // then commits the settled keyboard-open height once at progress = 1.
    expansion.meta.progress.set(1);
    expansion.meta.keyboardTrackingEnabled.set(true);
    mockKeyboardHeight = -150;
    mockKeyboardProgress = 0.5;
    mockReactions.forEach((run) => run());
    // liveSticky = (-150 + 13) + 30 = -107; settledSticky stays 0 -> extraHeight stays 552, delta = -107.
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.keyboardFlightDelta.get()).toBe(-107);

    mockKeyboardHeight = -300;
    mockKeyboardProgress = 1;
    mockReactions.forEach((run) => run());
    // stickyTranslation = (-300 + 26) + min(30, 274) = -244 -> availableHeight = 732 - 244 = 488 -> extra = 308.
    expect(expansion.meta.extraHeight.get()).toBe(308);
    expect(expansion.meta.keyboardFlightDelta.get()).toBe(0);

    // Dismissing keyboard while staying expanded commits full-height once at departure so the top edge
    // stays pinned while only GPU keyboardFlightDelta updates across mid-flight frames.
    mockKeyboardHeight = -150;
    mockKeyboardProgress = 0.5;
    mockReactions.forEach((run) => run());
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.keyboardFlightDelta.get()).toBe(-107);

    mockKeyboardHeight = -75;
    mockKeyboardProgress = 0.25;
    mockReactions.forEach((run) => run());
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.keyboardFlightDelta.get()).toBeCloseTo(-38.5);

    // Settled closed keyboard finishes with zero additional height change.
    mockKeyboardHeight = 0;
    mockKeyboardProgress = 0;
    mockReactions.forEach((run) => run());
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.keyboardFlightDelta.get()).toBe(0);

    // Dismissing keyboard while collapsing holds the settled keyboard-open extraHeight steady.
    mockKeyboardHeight = -300;
    mockKeyboardProgress = 1;
    mockReactions.forEach((run) => run());
    expect(expansion.meta.extraHeight.get()).toBe(308);

    act(() => expansion.actions.collapse());
    mockKeyboardHeight = -150;
    mockKeyboardProgress = 0.5;
    mockReactions.forEach((run) => run());
    expect(expansion.meta.extraHeight.get()).toBe(308);
    expect(expansion.meta.keyboardFlightDelta.get()).toBe(137);

    expansion.meta.keyboardTrackingEnabled.set(false);
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.keyboardFlightDelta.get()).toBe(0);
  });

  it('crossfades ComposerExpansionBackground opacity across the opening progress instead of popping opaque', () => {
    act(() => {
      renderer.unmount();
      renderer = create(
        <ComposerExpansion>
          <Probe />
          <ComposerExpansionBackground />
        </ComposerExpansion>,
      );
    });

    const backgroundNodes = () =>
      renderer.root.findAll(
        (node) => node.type === View && node.props.className?.includes('bg-popover'),
      );
    expect(backgroundNodes()).toHaveLength(0);

    act(() => expansion.actions.expand());
    expect(backgroundNodes()).toHaveLength(1);
    // Initial presentation commit starts transparent before progress advances.
    expect(StyleSheet.flatten(backgroundNodes()[0]!.props.style)).toMatchObject({ opacity: 0 });

    // Once mock progress reaches 1 (or >= 0.35), the opaque popover layer is fully visible.
    act(() =>
      renderer.update(
        <ComposerExpansion>
          <Probe />
          <ComposerExpansionBackground />
        </ComposerExpansion>,
      ),
    );
    expect(StyleSheet.flatten(backgroundNodes()[0]!.props.style)).toMatchObject({ opacity: 1 });

    expansion.meta.progress.set(0.175);
    act(() =>
      renderer.update(
        <ComposerExpansion>
          <Probe />
          <ComposerExpansionBackground />
        </ComposerExpansion>,
      ),
    );
    expect(StyleSheet.flatten(backgroundNodes()[0]!.props.style).opacity).toBeCloseTo(0.5);
  });

  it('tracks accessories reservation and resizeContent without mutating compactDockHeight', () => {
    act(() => {
      renderer.root.findByType(View).props.onLayout({ nativeEvent: { layout: { height: 844 } } });
      expansion.meta.compactDockHeight.set(150);
      expansion.meta.hasAccessoriesRow.set(true);
      expansion.meta.accessoriesCompactHeight.set(0);
      expansion.meta.accessoriesLiveHeight.set(0);
      expansion.actions.expand();
    });
    // availableHeight = 844 - (44 + 12) = 788; accessoriesDelta = 40 - 0 = 40 -> 788 - 150 - 40 = 598.
    expect(expansion.meta.extraHeight.get()).toBe(598);
    expect(expansion.meta.compactDockHeight.get()).toBe(150);

    // At progress = 0, accessoryLift lifts the field by 40pt so it starts at the compact text top.
    expansion.meta.progress.set(0);
    expect(expansion.meta.accessoryLift.get()).toBe(-40);

    // Adding an attachment row (60pt) while expanded grows expanded content and shrinks extraHeight
    // without touching compactDockHeight.
    expansion.meta.accessoriesLiveHeight.set(60);
    expect(expansion.meta.extraHeight.get()).toBe(578);
    expect(expansion.meta.compactDockHeight.get()).toBe(150);

    // resizeContent adjusts expanded height without mutating compactDockHeight.
    act(() => expansion.actions.resizeContent(24));
    expect(expansion.meta.extraHeight.get()).toBe(554);
    expect(expansion.meta.compactDockHeight.get()).toBe(150);
  });

  it('lets Back hide the keyboard before collapsing the editing surface', () => {
    let back: Parameters<typeof BackHandler.addEventListener>[1] | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, callback) => {
      back = callback;
      return { remove: jest.fn() };
    });
    act(() => expansion.actions.expand());

    mockKeyboardVisible = true;
    act(() => {
      expect(back?.({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
    });
    expect(mockDismissKeyboard).toHaveBeenCalledTimes(1);
    expect(expansion.state.isExpanded).toBe(true);

    mockKeyboardVisible = false;
    act(() => {
      expect(back?.({ type: 'hardwareBackPress', timeStamp: 1 })).toBe(true);
    });
    expect(expansion.state.isExpanded).toBe(false);
  });
});
