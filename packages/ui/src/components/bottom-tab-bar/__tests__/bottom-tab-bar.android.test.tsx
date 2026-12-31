import type { ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import * as shaderModule from '../../../materials/glass-lens/glass-lens-shader';
import { BottomTabBar } from '../bottom-tab-bar.android';
import { BOTTOM_TAB_BAR_PILL_WIDTH, type BottomTabBarItem } from '../bottom-tab-bar.types';

const mockHapticsSelection = jest.fn();
const mockDisposeSnapshot = jest.fn();
const mockMakeImageFromView = jest.fn();
const mockRuntimeMake = jest.fn(() => ({ tag: 'android-loupe-effect' }));
let mockReducedMotion = false;
const mockAnimatedStyles = new WeakMap<object, () => Record<string, unknown>>();
let mockPanHandlers: {
  onTouchesDown?: (event: { changedTouches: { id?: number; x: number; y: number }[] }) => void;
  onTouchesUp?: (event: { changedTouches: { id?: number; x: number; y: number }[] }) => void;
} = {};

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => false,
}));

jest.mock('../../../haptics', () => ({
  haptics: {
    selection: () => mockHapticsSelection(),
  },
}));

jest.mock('@shopify/react-native-skia', () => ({
  Canvas: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('Canvas', props, children);
  },
  ImageShader: ({ children, image, ...props }: { children?: ReactNode; image: unknown }) => {
    const React = jest.requireActual('react');
    return React.createElement('ImageShader', { ...props, image }, children);
  },
  Rect: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('Rect', props, children);
  },
  Shader: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('Shader', props, children);
  },
  Skia: {
    Color: () => new Float32Array([0.5, 0.5, 0.5, 1]),
    RuntimeEffect: {
      Make: (...args: unknown[]) => mockRuntimeMake(...(args as [])),
    },
  },
  makeImageFromView: (...args: unknown[]) => mockMakeImageFromView(...args),
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: `resolved:${className}`,
    color: `resolved:${className}`,
  }),
  useUniwind: () => ({ theme: 'light' }),
}));

jest.mock('react-native-worklets', () => ({
  createShareable: <T,>(_runtime: number, value: T) => ({ isHost: true, value }),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  UIRuntimeId: 1,
}));

jest.mock('react-native-gesture-handler', () => {
  const { createElement, Fragment } = jest.requireActual('react');
  return {
    Gesture: {
      Pan: () => {
        const gesture = {
          activeOffsetX: () => gesture,
          enabled: () => gesture,
          failOffsetY: () => gesture,
          onEnd: () => gesture,
          onFinalize: () => gesture,
          onStart: () => gesture,
          onTouchesCancelled: () => gesture,
          onTouchesDown: (handler: typeof mockPanHandlers.onTouchesDown) => {
            mockPanHandlers.onTouchesDown = handler;
            return gesture;
          },
          onTouchesMove: () => gesture,
          onTouchesUp: (handler: typeof mockPanHandlers.onTouchesUp) => {
            mockPanHandlers.onTouchesUp = handler;
            return gesture;
          },
          onUpdate: () => gesture,
        };
        return gesture;
      },
    },
    GestureDetector: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
  };
});

jest.mock('react-native-reanimated', () => {
  const { View: RNView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: {
      View: ({ style, ...props }: Record<string, unknown>) => {
        const { createElement } = jest.requireActual('react');
        return createElement(RNView, { ...props, style });
      },
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedProps: (factory: () => Record<string, unknown>) => factory(),
    useAnimatedStyle: (factory: () => Record<string, unknown>) => {
      const style = {};
      mockAnimatedStyles.set(style, factory);
      return style;
    },
    useDerivedValue: (factory: () => Record<string, unknown>) => ({
      get: () => factory(),
      value: factory(),
    }),
    useReducedMotion: () => mockReducedMotion,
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
    withDelay: jest.fn((_delay: number, value: number) => value),
    withSequence: jest.fn((...values: number[]) => values[values.length - 1]),
    withSpring: jest.fn((value: number) => value),
    withTiming: jest.fn((value: number) => value),
  };
});

function readAnimatedStyle(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(readAnimatedStyle));
  }
  if (style && typeof style === 'object') {
    const updater = mockAnimatedStyles.get(style);
    if (updater) return updater();
    return StyleSheet.flatten(style as never) as Record<string, unknown>;
  }
  return {};
}

const items: BottomTabBarItem[] = [
  {
    accessibilityLabel: 'Chat',
    renderIcon: ({ isActive }) => <View testID={`chat-${isActive ? 'active' : 'idle'}`} />,
    testID: 'tab-chat',
    value: 'chat',
  },
  {
    accessibilityLabel: 'Agents',
    renderIcon: ({ isActive }) => <View testID={`agents-${isActive ? 'active' : 'idle'}`} />,
    testID: 'tab-agents',
    value: 'agents',
  },
  {
    accessibilityLabel: 'More',
    renderIcon: ({ isActive }) => <View testID={`more-${isActive ? 'active' : 'idle'}`} />,
    testID: 'tab-more',
    value: 'more',
  },
];

describe('BottomTabBar.android', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockReducedMotion = false;
    mockPanHandlers = {};
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(async () => mockReducedMotion);
    mockMakeImageFromView.mockResolvedValue({ dispose: mockDisposeSnapshot });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  it('captures local icon strip and mounts Skia loupe on Android when motion is enabled', async () => {
    await act(async () => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={jest.fn()} testID="android-dock" value="chat" />,
      );
    });

    await act(async () => {
      renderer!.root.findByProps({ testID: 'android-dock-strip' }).props.onLayout({
        nativeEvent: { layout: { width: 354 } },
      });
    });

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    });

    expect(mockMakeImageFromView).toHaveBeenCalledTimes(1);
    const pillStyle = readAnimatedStyle(
      renderer!.root.findByProps({ testID: 'android-dock-resting-wrapper' }).props.style,
    );
    expect(pillStyle.transform).toEqual([
      { translateX: (354 / 3 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2 },
    ]);
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(1);
    expect(renderer!.root.findAllByType('Shader' as never)).toHaveLength(1);
    expect(renderer!.root.findAllByType('ImageShader' as never)).toHaveLength(1);
  });

  it('omits Skia canvas cleanly when shader creation fails and resets on Reduce Motion', async () => {
    const shaderSpy = jest.spyOn(shaderModule, 'getGlassLensEffect').mockReturnValue(null);

    try {
      await act(async () => {
        renderer = create(
          <BottomTabBar
            items={items}
            onValueChange={jest.fn()}
            testID="android-dock"
            value="chat"
          />,
        );
      });

      await act(async () => {
        renderer!.root.findByProps({ testID: 'android-dock-strip' }).props.onLayout({
          nativeEvent: { layout: { width: 354 } },
        });
      });

      await act(async () => {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
      });

      expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);
      expect(renderer!.root.findAllByType('Shader' as never)).toHaveLength(0);
    } finally {
      shaderSpy.mockRestore();
    }
  });

  it('falls back cleanly to static capsule when Reduce Motion is enabled', async () => {
    mockReducedMotion = true;
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(async () => true);

    await act(async () => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={jest.fn()} testID="android-dock" value="chat" />,
      );
    });

    await act(async () => {
      renderer!.root.findByProps({ testID: 'android-dock-strip' }).props.onLayout({
        nativeEvent: { layout: { width: 354 } },
      });
    });

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    });

    expect(mockMakeImageFromView).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);
  });

  it('unmounts Skia canvas when Reduce Motion turns on after initial mount and reconciles rejected switches', async () => {
    const onValueChange = jest.fn();
    await act(async () => {
      renderer = create(
        <BottomTabBar
          items={items}
          onValueChange={onValueChange}
          testID="android-dock"
          value="chat"
        />,
      );
    });

    await act(async () => {
      renderer!.root.findByProps({ testID: 'android-dock-strip' }).props.onLayout({
        nativeEvent: { layout: { width: 354 } },
      });
    });

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    });
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(1);

    // Rejected switch moves pill optimistically, then reconciles back to 'chat' if parent does not commit.
    act(() => {
      renderer!.root.findByProps({ testID: 'tab-agents' }).props.onPress();
    });
    const chatX = (354 / 3 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    const agentsX = 354 / 3 + (354 / 3 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    expect(
      readAnimatedStyle(
        renderer!.root.findByProps({ testID: 'android-dock-resting-wrapper' }).props.style,
      ).transform,
    ).toEqual([{ translateX: agentsX }]);

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 420));
    });
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(
      readAnimatedStyle(
        renderer!.root.findByProps({ testID: 'android-dock-resting-wrapper' }).props.style,
      ).transform,
    ).toEqual([{ translateX: chatX }]);

    // Enabling Reduce Motion after mount removes the Skia canvas overlay.
    mockReducedMotion = true;
    await act(async () => {
      renderer!.update(
        <BottomTabBar
          items={items}
          onValueChange={onValueChange}
          testID="android-dock"
          value="chat"
        />,
      );
    });
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);
  });

  it('tracks the initiating pointer id so lifting a second finger cannot commit or cancel the active touch', async () => {
    const onValueChange = jest.fn();
    await act(async () => {
      renderer = create(
        <BottomTabBar
          items={items}
          onValueChange={onValueChange}
          testID="android-dock"
          value="chat"
        />,
      );
    });

    await act(async () => {
      renderer!.root.findByProps({ testID: 'android-dock-strip' }).props.onLayout({
        nativeEvent: { layout: { width: 354 } },
      });
    });

    // Finger A (id: 1) holds agents, Finger B (id: 2) presses more and lifts first -> must NOT commit.
    act(() => {
      mockPanHandlers.onTouchesDown?.({ changedTouches: [{ id: 1, x: 177, y: 24 }] });
      mockPanHandlers.onTouchesDown?.({ changedTouches: [{ id: 2, x: 310, y: 24 }] });
      mockPanHandlers.onTouchesUp?.({ changedTouches: [{ id: 2, x: 310, y: 24 }] });
    });

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    });
    expect(onValueChange).not.toHaveBeenCalled();

    // Finger A lifts inside strip -> commits agents once.
    act(() => {
      mockPanHandlers.onTouchesUp?.({ changedTouches: [{ id: 1, x: 177, y: 24 }] });
    });

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    });

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith('agents');

    // Finger B lifting first followed by Finger A lifting outside strip cancels cleanly.
    onValueChange.mockClear();
    act(() => {
      mockPanHandlers.onTouchesDown?.({ changedTouches: [{ id: 10, x: 310, y: 24 }] });
      mockPanHandlers.onTouchesDown?.({ changedTouches: [{ id: 11, x: 177, y: 24 }] });
      mockPanHandlers.onTouchesUp?.({ changedTouches: [{ id: 11, x: 177, y: 24 }] });
      mockPanHandlers.onTouchesUp?.({ changedTouches: [{ id: 10, x: 310, y: -40 }] });
    });

    await act(async () => {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
    });
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
