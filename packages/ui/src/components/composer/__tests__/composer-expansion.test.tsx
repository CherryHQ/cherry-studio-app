import { useLayoutEffect } from 'react';
import { BackHandler, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ComposerExpansion, useComposerExpansion } from '../components/composer-expansion';

const mockDismissKeyboard = jest.fn();
const mockTransitions: { complete?: (finished: boolean) => void; target: number }[] = [];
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
  return {
    Easing: { bezier: () => 'settle' },
    ReduceMotion: { System: 'system' },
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
    useDerivedValue: (factory: () => number) => ({ get: factory }),
    withTiming: (target: number, _config: unknown, complete?: (finished: boolean) => void) => {
      mockTransitions.push({ target, complete });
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

  it('can close an expansion before its first render has committed', () => {
    act(() => {
      expansion.actions.expand();
      expansion.actions.collapse();
    });
    expect(mockTransitions.at(-1)?.target).toBe(0);
    act(() => mockTransitions.at(-1)?.complete?.(true));
    expect(expansion.state).toEqual({ isExpanded: false, isPresented: false });
  });

  it('computes fixed expanded height below topInset and GPU slide offsets across progress', () => {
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

    act(() => expansion.actions.expand());
    // availableHeight = 844 - (100 + 12) = 732; compactDockHeight = 180 (includes 30pt extraBottomOffset).
    // extraHeight stays fixed at 732 - 180 = 552 regardless of progress.
    expect(expansion.meta.extraHeight.get()).toBe(552);
    // When mock progress jumps immediately to 1, sheetOffset / toolbarOffset settle at 0.
    expect(expansion.meta.sheetOffset.get()).toBe(0);
    expect(expansion.meta.toolbarOffset.get()).toBe(0);

    // Mid-flight at progress = 0: GPU offsets align expanded sheet to compact top and stationary bottom anchor.
    expansion.meta.progress.set(0);
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.sheetOffset.get()).toBe(552);
    expect(expansion.meta.toolbarOffset.get()).toBe(-552);

    // Mid-flight at progress = 0.5: GPU offsets interpolate linearly without changing extraHeight.
    expansion.meta.progress.set(0.5);
    expect(expansion.meta.extraHeight.get()).toBe(552);
    expect(expansion.meta.sheetOffset.get()).toBe(276);
    expect(expansion.meta.toolbarOffset.get()).toBe(-276);

    // Live keyboard geometry reduces availableHeight only while this composer owns tracking.
    expansion.meta.progress.set(1);
    mockKeyboardHeight = -300;
    mockKeyboardProgress = 1;
    expansion.meta.keyboardTrackingEnabled.set(true);
    // stickyTranslation = (-300 + 26) + min(30, 274) = -244 -> availableHeight = 732 - 244 = 488 -> extra = 308.
    expect(expansion.meta.extraHeight.get()).toBe(308);

    expansion.meta.keyboardTrackingEnabled.set(false);
    expect(expansion.meta.extraHeight.get()).toBe(552);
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
