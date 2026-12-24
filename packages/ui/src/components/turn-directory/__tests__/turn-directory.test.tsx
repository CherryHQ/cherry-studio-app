import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TurnDirectory } from '../turn-directory';
import type { useTurnDirectory } from '../use-turn-directory';

let mockPlatformOS: 'ios' | 'android' = 'ios';
let mockSupportsLiquidGlass = true;
let mockReducedTransparency = false;
const mockRegisteredReactions = new Set<{
  prepare: () => unknown;
  react: (next: unknown, previous: unknown) => void;
  previous: unknown;
}>();

jest.mock('react-native', () => {
  const actual = jest.requireActual<typeof import('react-native')>('react-native');
  const platform = Object.create(actual.Platform, {
    OS: { get: () => mockPlatformOS },
  });
  return Object.defineProperties(Object.create(actual), {
    Platform: { get: () => platform },
  });
});

jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual<typeof import('react')>('react');
    const { View: RNView } = jest.requireActual<typeof import('react-native')>('react-native');
    return React.createElement(RNView, props, children);
  },
}));

jest.mock('../../../materials/glass-capability', () => ({
  supportsLiquidGlass: () => mockSupportsLiquidGlass,
}));

jest.mock('../../../../../../modules/liquid-material', () => ({
  liquidMaterialCapabilities: { supportsAndroidGpuMaterial: true },
}));

jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => mockReducedTransparency,
}));

jest.mock('../../../layout/use-layout-width', () => ({
  useLayoutWidth: () => ({ onLayout: jest.fn(), width: 390 }),
}));

jest.mock('react-native-keyboard-controller', () => ({
  useReanimatedKeyboardAnimation: () => ({
    height: { get: () => 0 },
    progress: { get: () => 0 },
  }),
}));

jest.mock('react-native-reanimated', () => {
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react');
  const { View: RNView } = jest.requireActual<typeof import('react-native')>('react-native');
  const interpolation = jest.requireActual('react-native-reanimated/src/interpolation');
  return {
    __esModule: true,
    default: { View: RNView },
    ...interpolation,
    useSharedValue: <T,>(initialValue: T) => {
      const ref = useRef({
        value: initialValue,
        get() {
          return this.value;
        },
        set(next: T) {
          this.value = next;
        },
      });
      return ref.current;
    },
    useAnimatedReaction: <T,>(prepare: () => T, react: (next: T, previous: T | null) => void) => {
      const entryRef = useRef<{
        prepare: () => unknown;
        react: (value: unknown, previous: unknown) => void;
        previous: unknown;
      } | null>(null);
      if (!entryRef.current) {
        entryRef.current = { prepare, react: react as never, previous: null };
      } else {
        entryRef.current.prepare = prepare;
        entryRef.current.react = react as never;
      }
      useEffect(() => {
        const entry = entryRef.current!;
        mockRegisteredReactions.add(entry);
        const nextValue = entry.prepare();
        entry.react(nextValue, entry.previous);
        entry.previous = nextValue;
        return () => {
          mockRegisteredReactions.delete(entry);
        };
      }, []);
    },
    useAnimatedStyle: (updater: () => Record<string, unknown>) => ({ __updater: updater }),
  };
});

function createMutableSharedValue(initialValue: number) {
  let current = initialValue;
  return {
    get: () => current,
    set: (next: number) => {
      current = next;
    },
  } as unknown as SharedValue<number>;
}

function flushAnimationReactions() {
  for (const entry of mockRegisteredReactions) {
    const next = entry.prepare();
    entry.react(next, entry.previous);
    entry.previous = next;
  }
}

describe('TurnDirectory', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockRegisteredReactions.clear();
    mockPlatformOS = 'ios';
    mockSupportsLiquidGlass = true;
    mockReducedTransparency = false;
    jest.clearAllMocks();
  });

  function createSession() {
    const motion = createMutableSharedValue(0);
    const scrollProgress = createMutableSharedValue(0);
    const bottomAccessoryHeight = createMutableSharedValue(0);
    const open = jest.fn();
    const close = jest.fn();
    const select = jest.fn();

    function render({ isOpen, hasExited }: { isOpen: boolean; hasExited: boolean }) {
      const controller = {
        isOpen,
        hasExited,
        open,
        close,
        select,
        motion,
        scrollProgress,
      } as unknown as ReturnType<typeof useTurnDirectory>;

      const element = (
        <TurnDirectory
          bottomAccessoryHeight={bottomAccessoryHeight}
          contentBottomInset={24}
          contentTopInset={56}
          controller={controller}
          keyboardOffset={0}
          title="History"
        >
          <View testID="panel-child" />
        </TurnDirectory>
      );

      act(() => {
        if (renderer) {
          renderer.update(element);
        } else {
          renderer = create(element);
        }
      });
    }

    function readPanelStyle() {
      const [panelWrapper] = renderer!.root.findAllByProps({
        className: 'max-h-full max-w-full shrink',
      });
      const styles = Array.isArray(panelWrapper!.props.style)
        ? panelWrapper!.props.style
        : [panelWrapper!.props.style];
      const evaluated = styles.map((item: unknown) =>
        item && typeof item === 'object' && '__updater' in item
          ? (item as { __updater: () => ViewStyle }).__updater()
          : (item as ViewStyle),
      );
      return StyleSheet.flatten(evaluated) ?? {};
    }

    function stepMotion(nextProgress: number) {
      motion.set(nextProgress);
      flushAnimationReactions();
      return readPanelStyle();
    }

    return { motion, readPanelStyle, render, stepMotion };
  }

  it('mounts opaque before reactions run, tracks peak across independent frames, and stays continuous on mid-close reopen on iOS Liquid Glass', () => {
    const session = createSession();
    session.render({ isOpen: false, hasExited: true });
    expect(renderer!.root.findAllByProps({ testID: 'turn-directory-layer' })).toHaveLength(0);

    // Mount open at motion = 0: style evaluates opaque on initial frame before any reaction advances motion.
    session.render({ isOpen: true, hasExited: false });
    expect(session.readPanelStyle()).toMatchObject({
      opacity: 1,
      transform: [{ translateX: 24 }, { scale: 0.86 }],
    });

    // Advance on animation frames without re-rendering React.
    expect(session.stepMotion(0.5).opacity).toBe(1);

    // Close and fade smoothly in [0, 0.25].
    session.render({ isOpen: false, hasExited: false });
    expect(session.stepMotion(0.125).opacity).toBeCloseTo(0.5);

    // Interrupt close by reopening: opacity must continue smoothly from 0.5 rather than jumping to 1.
    session.render({ isOpen: true, hasExited: false });
    expect(session.readPanelStyle().opacity).toBeCloseTo(0.5);
    expect(session.stepMotion(0.25).opacity).toBe(1);
  });

  it('fades smoothly when closed early and drops opacity to 0 when closed at zero progress on iOS Liquid Glass', () => {
    const session = createSession();
    session.render({ isOpen: false, hasExited: true });
    session.render({ isOpen: true, hasExited: false });
    expect(session.readPanelStyle().opacity).toBe(1);

    // Immediate close at zero progress hides the non-interactive panel rather than leaving it opaque.
    session.render({ isOpen: false, hasExited: false });
    expect(session.readPanelStyle().opacity).toBe(0);

    // Closing partway at 0.15 scales the fade from that peak without snapping.
    session.render({ isOpen: true, hasExited: false });
    expect(session.stepMotion(0.15).opacity).toBe(1);
    session.render({ isOpen: false, hasExited: false });
    expect(session.stepMotion(0.075).opacity).toBeCloseTo(0.5);
    expect(session.stepMotion(0).opacity).toBe(0);
  });

  it('starts each glass mount opaque and keeps the current fade when a close is interrupted', () => {
    const session = createSession();
    const open = { isOpen: true, hasExited: false };
    const closing = { isOpen: false, hasExited: false };
    mockReducedTransparency = true;
    session.render(open);
    expect(session.stepMotion(0.125).opacity).toBeCloseTo(0.5);

    mockReducedTransparency = false;
    session.render(open);
    expect(session.readPanelStyle().opacity).toBe(1);
    expect(session.stepMotion(0.125).opacity).toBe(1);
    session.render(closing);
    expect(session.stepMotion(0.0625).opacity).toBeCloseTo(0.5);
    session.render(open);
    expect(session.readPanelStyle().opacity).toBeCloseTo(0.5);
    expect(session.stepMotion(1).opacity).toBe(1);

    session.render(closing);
    mockReducedTransparency = true;
    session.render(closing);
    expect(session.stepMotion(0.125).opacity).toBeCloseTo(0.5);
    mockReducedTransparency = false;
    session.render(closing);
    expect(session.readPanelStyle().opacity).toBe(1);
    expect(session.stepMotion(0.125).opacity).toBe(1);
    expect(session.stepMotion(0.0625).opacity).toBeCloseTo(0.5);
    expect(session.stepMotion(0).opacity).toBe(0);
  });

  test.each([
    { platform: 'ios' as const, supportsGlass: false, reducedTransparency: false },
    { platform: 'ios' as const, supportsGlass: true, reducedTransparency: true },
    { platform: 'android' as const, supportsGlass: false, reducedTransparency: false },
  ])(
    'fades in on $platform without native iOS glass (reduced transparency: $reducedTransparency)',
    ({ platform, supportsGlass, reducedTransparency }) => {
      mockPlatformOS = platform;
      mockSupportsLiquidGlass = supportsGlass;
      mockReducedTransparency = reducedTransparency;

      const session = createSession();
      session.render({ isOpen: false, hasExited: true });
      session.render({ isOpen: true, hasExited: false });

      expect(session.readPanelStyle().opacity).toBe(0);
      expect(session.stepMotion(0.125).opacity).toBeCloseTo(0.5);
    },
  );
});
