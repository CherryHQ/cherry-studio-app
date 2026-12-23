import {
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_COLORS,
  CHERRY_IP_OUTFIT_IDS,
  CHERRY_IP_VIEWBOX,
} from '@cherrystudio/cherry-avatar';
import { CherryIpAvatar } from '@cherrystudio/ui/components';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let mockTheme: 'light' | 'dark' = 'light';
const mockThemeListeners = new Set<() => void>();
let mockReduceMotion = false;
let reduceMotionListener: ((enabled: boolean) => void) | undefined;
let appStateListener: ((state: string) => void) | undefined;

const mockCancelAnimation = jest.fn();
const mockWithRepeat = jest.fn((value: number) => value);
const mockWithSequence = jest.fn((...values: number[]) => values.at(-1) ?? 0);
const mockWithTiming = jest.fn((value: number) => value);

jest.mock('react-native-reanimated', () => {
  const { View: RNView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: {
      View: (props: Record<string, unknown>) => {
        const { createElement } = jest.requireActual('react');
        return createElement(RNView, props);
      },
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never', System: 'system' },
    cancelAnimation: (...args: unknown[]) => mockCancelAnimation(...args),
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue: <T,>(initialValue: T) => {
      const { useRef } = jest.requireActual('react');
      const ref = useRef(null as unknown);
      if (ref.current === null) {
        let current = initialValue;
        ref.current = {
          get: () => current,
          set: (next: T) => {
            current = next;
          },
          get value() {
            return current;
          },
          set value(next: T) {
            current = next;
          },
        };
      }
      return ref.current;
    },
    withRepeat: (...args: unknown[]) => mockWithRepeat(...(args as [number])),
    withSequence: (...args: unknown[]) => mockWithSequence(...(args as number[])),
    withTiming: (...args: unknown[]) => mockWithTiming(...(args as [number])),
  };
});

jest.mock('uniwind', () => {
  const React = jest.requireActual('react');
  return {
    useUniwind: () => {
      const [, forceUpdate] = React.useState(0);
      React.useEffect(() => {
        const listener = () => forceUpdate((n: number) => n + 1);
        mockThemeListeners.add(listener);
        return () => {
          mockThemeListeners.delete(listener);
        };
      }, []);
      return { theme: mockTheme };
    },
  };
});

jest.mock('react-native-svg', () => {
  const React = jest.requireActual('react');
  const mockNode = (name: string) => {
    const MockSvgNode = (props: object) => React.createElement(name, props);
    MockSvgNode.displayName = `Mock(${name})`;
    return MockSvgNode;
  };
  return {
    __esModule: true,
    default: mockNode('svg'),
    Circle: mockNode('circle'),
    Ellipse: mockNode('ellipse'),
    G: mockNode('g'),
    Line: mockNode('line'),
    Path: mockNode('path'),
    Rect: mockNode('rect'),
  };
});

describe('CherryIpAvatar', () => {
  let tree: ReactTestRenderer;
  let rafSpy: jest.SpyInstance;
  let cancelRafSpy: jest.SpyInstance;

  beforeEach(() => {
    mockCancelAnimation.mockClear();
    mockWithRepeat.mockClear();
    mockWithSequence.mockClear();
    mockWithTiming.mockClear();
    mockTheme = 'light';
    mockThemeListeners.clear();
    mockReduceMotion = false;
    reduceMotionListener = undefined;
    appStateListener = undefined;
    AppState.currentState = 'active';

    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockImplementation(async () => mockReduceMotion);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((event, handler) => {
      if (event === 'reduceMotionChanged') {
        reduceMotionListener = handler as (enabled: boolean) => void;
      }
      return { remove: jest.fn() } as never;
    });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
      if (event === 'change') {
        appStateListener = handler as (state: string) => void;
      }
      return { remove: jest.fn() } as never;
    });

    let nextRafId = 1;
    rafSpy = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => {
      nextRafId += 1;
      return nextRafId;
    });
    cancelRafSpy = jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
  });

  it('renders deterministic static SVG for all 11 outfits and 8 colors without scheduling rAF', () => {
    for (const outfit of CHERRY_IP_OUTFIT_IDS) {
      for (const color of CHERRY_IP_COLOR_IDS) {
        act(() => {
          tree = create(<CherryIpAvatar color={color} outfit={outfit} size={48} />);
        });
        const svg = tree.root.findByType('svg' as never);
        expect(svg.props.viewBox).toBe(CHERRY_IP_VIEWBOX);
        expect(svg.props.width).toBe(48);
        expect(svg.props.height).toBe(48);
        act(() => tree.unmount());
      }
    }
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('skips ambient motion subscriptions and hidden xEyes paths on static list avatars', () => {
    const reduceMotionSpy = jest.spyOn(AccessibilityInfo, 'addEventListener');
    const appStateSpy = jest.spyOn(AppState, 'addEventListener');

    act(() => {
      tree = create(<CherryIpAvatar color="cherry" outfit="mochi" size={28} state="idle" />);
    });

    expect(reduceMotionSpy).not.toHaveBeenCalled();
    expect(appStateSpy).not.toHaveBeenCalled();
    const paths = tree.root.findAllByType('path' as never);
    // Body + left eye + right eye (no hidden xEyes paths when xEyesOpacity === 0).
    expect(paths).toHaveLength(3);
  });

  it('adapts the ink palette for dark mode', () => {
    act(() => {
      tree = create(<CherryIpAvatar color="ink" outfit="sprout" size={40} />);
    });
    const lightPaths = tree.root.findAllByType('path' as never);
    expect(lightPaths.some((node) => node.props.fill === CHERRY_IP_COLORS.ink.body)).toBe(true);

    mockTheme = 'dark';
    act(() => {
      mockThemeListeners.forEach((listener) => listener());
    });
    const darkPaths = tree.root.findAllByType('path' as never);
    expect(darkPaths.some((node) => node.props.fill === CHERRY_IP_COLORS.ink.darkBody)).toBe(true);
  });

  it('keeps idle avatars static at 0fps even when animated is enabled without scheduling rAF or repeat loops', async () => {
    const reduceMotionSpy = jest.spyOn(AccessibilityInfo, 'addEventListener');
    const appStateSpy = jest.spyOn(AppState, 'addEventListener');

    await act(async () => {
      tree = create(<CherryIpAvatar animated outfit="sprout" size={64} state="idle" />);
    });

    expect(rafSpy).not.toHaveBeenCalled();
    expect(mockWithRepeat).not.toHaveBeenCalled();
    expect(reduceMotionSpy).not.toHaveBeenCalled();
    expect(appStateSpy).not.toHaveBeenCalled();
  });

  it('initializes animated expressive states from t=0 rather than the mid-cycle static showcase frame', async () => {
    let staticTree: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        staticTree = create(<CherryIpAvatar outfit="mochi" size={64} state="thinking" />);
        tree = create(<CherryIpAvatar animated outfit="mochi" size={64} state="thinking" />);
      });
      // Static thinking showcase renders the mid-cycle thinking dots; animated mount starts at t=0 before dots appear.
      const staticCircles = staticTree!.root.findAllByType('circle' as never);
      const animatedCircles = tree!.root.findAllByType('circle' as never);
      expect(staticCircles.length).toBeGreaterThan(animatedCircles.length);
    } finally {
      act(() => staticTree?.unmount());
    }
  });

  it('pauses rAF for expressive states when OS reduce motion is enabled or the app moves to background', async () => {
    await act(async () => {
      tree = create(<CherryIpAvatar animated outfit="sprout" size={64} state="thinking" />);
    });
    expect(rafSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      reduceMotionListener?.(true);
    });
    expect(cancelRafSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      reduceMotionListener?.(false);
    });
    const callsAfterResume = rafSpy.mock.calls.length;
    expect(callsAfterResume).toBeGreaterThan(1);

    act(() => {
      AppState.currentState = 'background';
      appStateListener?.('background');
    });
    expect(cancelRafSpy).toHaveBeenCalledTimes(2);
  });

  it('stops scheduling rAF once a stationary paused state settles', async () => {
    let nowMs = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
    const queued: FrameRequestCallback[] = [];
    rafSpy.mockImplementation((cb: FrameRequestCallback) => {
      queued.push(cb);
      return queued.length;
    });

    await act(async () => {
      tree = create(<CherryIpAvatar animated outfit="sprout" size={64} state="paused" />);
    });

    expect(queued.length).toBe(1);
    for (let i = 0; i < 60 && queued.length > 0; i += 1) {
      nowMs += 40;
      const cb = queued.shift()!;
      act(() => {
        cb(nowMs);
      });
    }

    expect(queued.length).toBe(0);
  });

  it('uses GPU-only Reanimated transforms without 30fps rAF on Android for expressive states', async () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    try {
      await act(async () => {
        tree = create(
          <CherryIpAvatar
            animated
            outfit="sprout"
            reactionTrigger={0}
            size={52}
            state="thinking"
          />,
        );
      });

      expect(rafSpy).not.toHaveBeenCalled();
      expect(mockWithRepeat).toHaveBeenCalledTimes(3);
      expect(mockWithSequence).toHaveBeenCalledTimes(3);
      expect(mockWithTiming).toHaveBeenCalled();

      mockWithSequence.mockClear();
      await act(async () => {
        tree.update(
          <CherryIpAvatar
            animated
            outfit="sprout"
            reactionTrigger={1}
            size={52}
            state="thinking"
          />,
        );
      });
      expect(rafSpy).not.toHaveBeenCalled();
      expect(mockWithSequence).toHaveBeenCalledTimes(1);

      // Switching active state while a tap reaction is playing must not cancel reactionY mid-hop.
      mockCancelAnimation.mockClear();
      await act(async () => {
        tree.update(
          <CherryIpAvatar animated outfit="sprout" reactionTrigger={1} size={52} state="running" />,
        );
      });
      // Only translateY, rotationDeg, and scale are cancelled on cleanup + re-run (not reactionY).
      expect(mockCancelAnimation).toHaveBeenCalledTimes(6);

      mockCancelAnimation.mockClear();
      await act(async () => {
        reduceMotionListener?.(true);
      });
      expect(mockCancelAnimation).toHaveBeenCalled();

      await act(async () => {
        reduceMotionListener?.(false);
      });
      mockWithRepeat.mockClear();
      mockWithSequence.mockClear();

      await act(async () => {
        tree.update(
          <CherryIpAvatar animated outfit="sprout" reactionTrigger={1} size={52} state="success" />,
        );
      });
      expect(rafSpy).not.toHaveBeenCalled();
      expect(mockWithRepeat).not.toHaveBeenCalled();
      expect(mockWithSequence).toHaveBeenCalledTimes(2);

      mockWithSequence.mockClear();
      await act(async () => {
        tree.update(
          <CherryIpAvatar animated outfit="sprout" reactionTrigger={1} size={52} state="error" />,
        );
      });
      expect(rafSpy).not.toHaveBeenCalled();
      expect(mockWithRepeat).not.toHaveBeenCalled();
      expect(mockWithSequence).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });
});
