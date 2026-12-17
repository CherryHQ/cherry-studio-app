import {
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_COLORS,
  CHERRY_IP_OUTFIT_IDS,
  CHERRY_IP_VIEWBOX,
} from '@cherrystudio/cherry-avatar';
import { CherryIpAvatar } from '@cherrystudio/ui/components';
import { AccessibilityInfo, AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let mockTheme: 'light' | 'dark' = 'light';
const mockThemeListeners = new Set<() => void>();
let mockReduceMotion = false;
let reduceMotionListener: ((enabled: boolean) => void) | undefined;
let appStateListener: ((state: string) => void) | undefined;

jest.mock('react-native-reanimated', () => ({
  useReducedMotion: () => false,
}));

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

  it('pauses rAF when OS reduce motion is enabled or the app moves to background', async () => {
    await act(async () => {
      tree = create(<CherryIpAvatar animated outfit="sprout" size={64} />);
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
});
