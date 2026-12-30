import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NavigationReadingContext } from '../../../layout/reading-dock';
import {
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
} from '../../../materials/glass-lens/glass-lens-shader';
import { ReadingProvider } from '../../navigation-dock/reading-provider';
import { BottomTabBar } from '../bottom-tab-bar.ios';
import {
  BOTTOM_TAB_BAR_PILL_HEIGHT,
  BOTTOM_TAB_BAR_PILL_WIDTH,
  BOTTOM_TAB_BAR_ROW_HEIGHT,
  type BottomTabBarItem,
} from '../bottom-tab-bar.types';

const mockHapticsSelection = jest.fn();
const mockDisposeSnapshot = jest.fn();
const mockMakeImageFromView = jest.fn();
const mockRuntimeMake = jest.fn(() => ({ tag: 'loupe-effect' }));
const mockSharedValueGet = jest.fn();
const mockAnimatedStyles = new WeakMap<object, () => Record<string, unknown>>();
let mockCommittedImage: unknown;
let mockReducedMotion = false;
let mockReducedTransparency = false;

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../../surface', () => ({ Surface: 'Surface' }));
jest.mock('../../tactile-pressable', () => ({ TactilePressable: 'TactilePressable' }));

jest.mock('../../../haptics', () => ({
  haptics: {
    selection: (...args: unknown[]) => mockHapticsSelection(...args),
  },
}));

jest.mock('@shopify/react-native-skia', () => ({
  Canvas: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('Canvas', props, children);
  },
  ImageShader: ({ children, image, ...props }: { children?: ReactNode; image: unknown }) => {
    const React = jest.requireActual('react');
    React.useLayoutEffect(() => {
      mockCommittedImage = image;
      return () => {
        mockCommittedImage = undefined;
      };
    }, [image]);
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
  const { createElement } = jest.requireActual('react');
  return {
    Gesture: {
      Pan: () => {
        const handlers: Record<string, unknown> = {};
        const gesture = {
          handlers,
          enabled: () => gesture,
          activeOffsetX: () => gesture,
          failOffsetY: () => gesture,
          onStart: (handler: unknown) => {
            handlers.onStart = handler;
            return gesture;
          },
          onUpdate: (handler: unknown) => {
            handlers.onUpdate = handler;
            return gesture;
          },
          onEnd: (handler: unknown) => {
            handlers.onEnd = handler;
            return gesture;
          },
          onFinalize: (handler: unknown) => {
            handlers.onFinalize = handler;
            return gesture;
          },
          onTouchesCancelled: (handler: unknown) => {
            handlers.onTouchesCancelled = handler;
            return gesture;
          },
          onTouchesDown: (handler: unknown) => {
            handlers.onTouchesDown = handler;
            return gesture;
          },
          onTouchesMove: (handler: unknown) => {
            handlers.onTouchesMove = handler;
            return gesture;
          },
          onTouchesUp: (handler: unknown) => {
            handlers.onTouchesUp = handler;
            return gesture;
          },
        };
        return gesture;
      },
    },
    GestureDetector: ({ children, gesture }: { children?: ReactNode; gesture: unknown }) =>
      createElement('GestureDetector', { gesture }, children),
  };
});

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => mockReducedTransparency,
}));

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
    useAnimatedProps: (factory: () => Record<string, unknown>) => factory,
    useAnimatedReaction: jest.fn(),
    useAnimatedStyle: (factory: () => Record<string, unknown>) => {
      const style = {};
      mockAnimatedStyles.set(style, factory);
      return style;
    },
    useDerivedValue: <T,>(factory: () => T) => {
      // Reanimated keeps the same handle when it replaces the updater.
      const { useMemo, useRef } = jest.requireActual<typeof import('react')>('react');
      const updater = useRef(factory);
      updater.current = factory;
      return useMemo(
        () => ({
          get: () => updater.current(),
          get value() {
            return updater.current();
          },
        }),
        [],
      );
    },
    useSharedValue: <T,>(initialValue: T) => {
      const { useRef } = jest.requireActual('react');
      const ref = useRef(null as unknown);
      if (ref.current === null) {
        let current = initialValue;
        ref.current = {
          get: () => {
            mockSharedValueGet();
            return current;
          },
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
    withSequence: jest.fn((...values: (number | string)[]) => values[values.length - 1]),
    withSpring: jest.fn((value: number) => value),
    withTiming: jest.fn((value: number) => value),
  };
});

const reanimated = jest.requireMock('react-native-reanimated') as {
  withDelay: jest.Mock;
  withSequence: jest.Mock;
  withSpring: jest.Mock;
  withTiming: jest.Mock;
};

function readAnimatedStyle(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(readAnimatedStyle));
  }
  if (style && typeof style === 'object') {
    const updater = mockAnimatedStyles.get(style);
    if (updater) {
      return updater();
    }
    return StyleSheet.flatten(style as never) as Record<string, unknown>;
  }
  return {};
}

function makeItems(overrides?: Partial<Record<'agents' | 'drawings', Partial<BottomTabBarItem>>>) {
  return [
    {
      accessibilityLabel: 'Chat',
      renderIcon: ({ isActive }: { isActive: boolean }) => (
        <View testID={`icon-chat-${isActive ? 'active' : 'idle'}`} />
      ),
      testID: 'tab-chat',
      value: 'chat',
    },
    {
      accessibilityLabel: 'Agents',
      renderIcon: ({ isActive }: { isActive: boolean }) => (
        <View testID={`icon-agents-${isActive ? 'active' : 'idle'}`} />
      ),
      testID: 'tab-agents',
      value: 'agents',
      ...overrides?.agents,
    },
    ...(overrides?.drawings
      ? [
          {
            accessibilityLabel: 'Drawings',
            renderIcon: ({ isActive }: { isActive: boolean }) => (
              <View testID={`icon-drawings-${isActive ? 'active' : 'idle'}`} />
            ),
            testID: 'tab-drawings',
            value: 'drawings',
            ...overrides.drawings,
          },
        ]
      : []),
    {
      accessibilityLabel: 'More',
      renderIcon: ({ isActive }: { isActive: boolean }) => (
        <View testID={`icon-more-${isActive ? 'active' : 'idle'}`} />
      ),
      testID: 'tab-more',
      value: 'more',
    },
  ] satisfies BottomTabBarItem[];
}

async function flushCaptureFrames() {
  await act(async () => {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 60));
  });
}

async function flushAnimationFrame() {
  await act(async () => {
    await new Promise((resolve) => globalThis.requestAnimationFrame(() => resolve(undefined)));
  });
}

async function flushCoalesceWindow() {
  await act(async () => {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 120));
  });
}

describe('BottomTabBar.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  function measureStrip(width = 354) {
    act(() => {
      renderer!.root.findByProps({ testID: 'dock-strip' }).props.onLayout({
        nativeEvent: { layout: { width } },
      });
    });
  }

  function getScrubHandlers() {
    return renderer!.root.findByType('GestureDetector' as never).props.gesture.handlers;
  }

  function getPillX() {
    return readAnimatedStyle(
      renderer!.root.findByProps({ testID: 'dock-resting-wrapper' }).props.style,
    ).transform;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockReducedMotion = false;
    mockReducedTransparency = false;
    mockMakeImageFromView.mockReset().mockResolvedValue({ dispose: mockDisposeSnapshot });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('hands touches to the editor and expands without remounting or navigating', () => {
    const items = makeItems();
    const onValueChange = jest.fn();
    const expand = jest.fn();
    let progress = 1;
    const reading = {
      enabled: true,
      expandLabel: 'Show menu',
      progress: { get: () => progress },
      actions: { expand, requestCollapse: jest.fn() },
      row: { reportAvailability: jest.fn(), release: jest.fn() },
    };
    const renderBar = (scope = reading) => (
      <NavigationReadingContext value={scope}>
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />
      </NavigationReadingContext>
    );
    act(() => {
      renderer = create(renderBar());
    });
    measureStrip();
    const strip = renderer!.root.findByProps({ testID: 'dock-strip' });
    const agentsIcon = renderer!.root
      .findByProps({ testID: 'tab-agents' })
      .findByProps({ pointerEvents: 'none' });
    const iconOpacity = () => readAnimatedStyle(agentsIcon.props.style).opacity;
    expect(iconOpacity()).toBe(0);
    expect(strip.props.animatedProps()).toMatchObject({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
    });
    expect(renderer!.root.findByProps({ testID: 'dock-row' }).props.pointerEvents).toBe('box-none');
    const button = renderer!.root.findByType('TactilePressable' as never);
    expect(button.props.accessibilityLabel).toBe('Show menu');
    expect(button.parent!.props.animatedProps()).toMatchObject({
      pointerEvents: 'box-none',
      accessibilityElementsHidden: false,
    });
    act(() => button.props.onPress());
    expect(expand).toHaveBeenCalledTimes(1);
    expect(onValueChange).not.toHaveBeenCalled();
    progress = 0;
    expect(strip.props.animatedProps()).toMatchObject({
      pointerEvents: 'auto',
      accessibilityElementsHidden: false,
    });
    expect(button.parent!.props.animatedProps()).toMatchObject({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
    });
    expect(renderer!.root.findByType('TactilePressable' as never)).toBe(button);

    // A different destination owns the row before the previous animation resets.
    progress = 1;
    act(() => renderer!.update(renderBar({ ...reading, enabled: false })));
    expect(strip.props.animatedProps().pointerEvents).toBe('auto');
    expect(iconOpacity()).toBe(1);
    expect(button.parent!.props.animatedProps().pointerEvents).toBe('none');
    expect(renderer!.root.findByType('TactilePressable' as never)).toBe(button);

    progress = 0.15;
    act(() => renderer!.update(renderBar()));
    expect(iconOpacity()).toBeGreaterThan(0);
    expect(iconOpacity()).toBeLessThan(1);
  });

  it('restores the icon scale when Reduce Motion turns on during a press', () => {
    const items = makeItems();
    const renderBar = () => <BottomTabBar items={items} onValueChange={jest.fn()} value="chat" />;
    act(() => {
      renderer = create(renderBar());
    });
    const tab = renderer!.root.findByProps({ testID: 'tab-chat' });
    const iconScale = () =>
      readAnimatedStyle(tab.findByProps({ pointerEvents: 'none' }).props.style).transform;
    act(() => tab.props.onPressIn());
    expect(iconScale()).toEqual([{ scale: 0.95 }]);
    expect(reanimated.withTiming).toHaveBeenCalledWith(
      0.95,
      expect.objectContaining({ reduceMotion: 'never' }),
    );

    mockReducedMotion = true;
    act(() => renderer!.update(renderBar()));
    expect(iconScale()).toEqual([{ scale: 1 }]);

    mockReducedMotion = false;
    act(() => renderer!.update(renderBar()));
    act(() => {
      tab.props.onPressIn();
      tab.props.onPressOut();
    });
    expect(reanimated.withSpring).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ reduceMotion: 'never' }),
    );
  });

  it('renders borderless resting geometry, captures active icon strip, and mounts GPU SkSL loupe canvas', async () => {
    const items = makeItems({ drawings: {} });
    act(() => {
      renderer = create(
        <BottomTabBar
          accessibilityLabel="Main navigation"
          items={items}
          onValueChange={jest.fn()}
          testID="dock"
          value="chat"
        />,
      );
    });

    const row = renderer!.root.findByProps({ testID: 'dock-row' });
    expect(row.props.accessibilityRole).toBe('tablist');
    expect(row.props.className.split(' ')).toEqual(
      expect.arrayContaining(['h-12', 'w-full', 'flex-row', 'px-6']),
    );
    expect(row.props.className).not.toMatch(/\bborder\b/);

    const strip = renderer!.root.findByProps({ testID: 'dock-strip' });
    act(() => {
      strip.props.onLayout({ nativeEvent: { layout: { width: 354 } } });
    });

    await flushCaptureFrames();
    expect(mockMakeImageFromView).toHaveBeenCalled();

    const expectedX = (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    const restingWrapper = renderer!.root.findByProps({ testID: 'dock-resting-wrapper' });
    expect(readAnimatedStyle(restingWrapper.props.style)).toMatchObject({
      height: BOTTOM_TAB_BAR_PILL_HEIGHT,
      opacity: 1,
      transform: [{ translateX: expectedX }],
      width: BOTTOM_TAB_BAR_PILL_WIDTH,
    });

    const restingPill = renderer!.root.findByProps({ testID: 'dock-resting-pill' });
    expect(restingPill.props.className.split(' ')).toEqual(
      expect.arrayContaining(['bg-secondary-active/75', 'dark:bg-secondary-active']),
    );

    const loupeIcons = renderer!.root.findByProps({ testID: 'dock-loupe-icons' });
    expect(readAnimatedStyle(loupeIcons.props.style)).toMatchObject({
      transform: [{ translateX: -expectedX }],
      width: 354,
    });

    const canvas = renderer!.root.findByType('Canvas' as never);
    expect(canvas.props.testID).toBe('dock-lens');
    expect(canvas.findByType('Shader' as never)).toBeTruthy();
    expect(canvas.findByType('ImageShader' as never)).toBeTruthy();

    expect(BOTTOM_TAB_BAR_ROW_HEIGHT).toBe(48);
    expect(BOTTOM_TAB_BAR_PILL_WIDTH).toBe(76);
    expect(BOTTOM_TAB_BAR_PILL_HEIGHT).toBe(44);

    const chatTab = renderer!.root.findByProps({ testID: 'tab-chat' });
    expect(chatTab.props.accessibilityRole).toBe('tab');
    expect(chatTab.props.accessibilityState).toEqual({ disabled: undefined, selected: true });
    expect(chatTab.findByProps({ testID: 'icon-chat-idle' })).toBeTruthy();

    act(() => renderer?.unmount());
    renderer = undefined;
    expect(mockDisposeSnapshot).toHaveBeenCalledTimes(1);
  });

  it('gives the UI-thread loupe and spring a 1-frame head start before route switching without reading shared values', async () => {
    const onValueChange = jest.fn();
    const items = makeItems({ drawings: {} });

    act(() => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
      );
    });

    const strip = renderer!.root.findByProps({ testID: 'dock-strip' });
    act(() => {
      strip.props.onLayout({ nativeEvent: { layout: { width: 354 } } });
    });

    await flushCaptureFrames();
    mockSharedValueGet.mockClear();

    const moreTab = renderer!.root.findByProps({ testID: 'tab-more' });
    act(() => {
      moreTab.props.onPress();
    });

    const targetMoreX = 3 * (354 / 4) + (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    expect(mockSharedValueGet).not.toHaveBeenCalled();
    expect(mockHapticsSelection).toHaveBeenCalledTimes(1);
    expect(mockHapticsSelection).toHaveBeenCalledWith();
    expect(onValueChange).not.toHaveBeenCalled();
    expect(reanimated.withSpring).toHaveBeenCalledWith(
      targetMoreX,
      expect.objectContaining({ damping: 32, stiffness: 520, reduceMotion: 'never' }),
    );
    expect(reanimated.withSequence).toHaveBeenCalledWith('never', 1, 0);
    expect(reanimated.withDelay).toHaveBeenCalledWith(140, 0, 'never');
    expect(reanimated.withTiming).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ reduceMotion: 'never' }),
    );
    expect(reanimated.withTiming).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ reduceMotion: 'never' }),
    );

    await flushAnimationFrame();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith('more');

    act(() => {
      renderer!.update(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="more" />,
      );
    });

    const loupeIcons = renderer!.root.findByProps({ testID: 'dock-loupe-icons' });
    expect(readAnimatedStyle(loupeIcons.props.style).transform).toEqual([
      { translateX: -targetMoreX },
    ]);

    // Rapid burst taps within the rapid-tap window coalesce intermediate route mounts and commit only the last tab.
    onValueChange.mockClear();
    const agentsTab = renderer!.root.findByProps({ testID: 'tab-agents' });
    const drawingsTab = renderer!.root.findByProps({ testID: 'tab-drawings' });
    const chatTab = renderer!.root.findByProps({ testID: 'tab-chat' });
    act(() => {
      agentsTab.props.onPress();
      drawingsTab.props.onPress();
      chatTab.props.onPress();
    });
    expect(onValueChange).not.toHaveBeenCalled();
    await flushAnimationFrame();
    expect(onValueChange).not.toHaveBeenCalled();
    await flushCoalesceWindow();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith('chat');
  });

  it('ignores stale startTransition commits without yanking pillX backward or restarting the loupe', async () => {
    const onValueChange = jest.fn();
    const items = makeItems({ drawings: {} });
    act(() => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    act(() => {
      renderer!.root.findByProps({ testID: 'tab-agents' }).props.onPress();
    });
    await flushAnimationFrame();
    expect(onValueChange).toHaveBeenCalledWith('agents');

    act(() => {
      renderer!.root.findByProps({ testID: 'tab-more' }).props.onPress();
    });

    const targetMoreX = 3 * (354 / 4) + (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    expect(getPillX()).toEqual([{ translateX: targetMoreX }]);
    reanimated.withSpring.mockClear();
    reanimated.withSequence.mockClear();

    // Simulate the earlier 'agents' transition committing after 'more' was tapped.
    act(() => {
      renderer!.update(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="agents" />,
      );
    });
    expect(reanimated.withSpring).not.toHaveBeenCalled();
    expect(reanimated.withSequence).not.toHaveBeenCalled();
    expect(getPillX()).toEqual([{ translateX: targetMoreX }]);

    await flushCoalesceWindow();
    expect(onValueChange).toHaveBeenLastCalledWith('more');

    act(() => {
      renderer!.update(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="more" />,
      );
    });
    expect(reanimated.withSpring).not.toHaveBeenCalled();
    expect(reanimated.withSequence).not.toHaveBeenCalled();
  });

  it('handles rapid A -> B -> A before B dispatches without calling onValueChange', async () => {
    const onValueChange = jest.fn();
    const items = makeItems({ drawings: {} });
    act(() => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const chatX = (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    act(() => {
      renderer!.root.findByProps({ testID: 'tab-agents' }).props.onPress();
      renderer!.root.findByProps({ testID: 'tab-chat' }).props.onPress();
    });

    expect(mockHapticsSelection).toHaveBeenCalledTimes(2);
    expect(getPillX()).toEqual([{ translateX: chatX }]);
    await flushCoalesceWindow();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('never blocks external navigation updates after a dispatched tap', async () => {
    const onValueChange = jest.fn();
    const items = makeItems({ drawings: {} });
    act(() => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    act(() => {
      renderer!.root.findByProps({ testID: 'tab-agents' }).props.onPress();
    });
    await flushAnimationFrame();
    expect(onValueChange).toHaveBeenCalledWith('agents');

    act(() => {
      renderer!.update(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="more" />,
      );
    });

    const targetMoreX = 3 * (354 / 4) + (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    expect(getPillX()).toEqual([{ translateX: targetMoreX }]);
  });

  it.each([false, true])(
    'keeps unrelated slots and icon strips stable on tab round trips (reading provider enabled for chat = %s)',
    async (withReadingProvider) => {
      const renderIcon = jest.fn(() => <View />);
      const items = makeItems({ drawings: { renderIcon } });
      const onValueChange = jest.fn();
      const renderBar = (value: string) => {
        const bar = (
          <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value={value} />
        );
        if (!withReadingProvider) return bar;
        return (
          <ReadingProvider enabled={value === 'chat'} expandLabel="Show menu">
            {bar}
          </ReadingProvider>
        );
      };
      act(() => {
        renderer = create(renderBar('chat'));
      });
      measureStrip();
      await flushCaptureFrames();
      renderIcon.mockClear();

      act(() => renderer!.update(renderBar('more')));
      expect(renderIcon).not.toHaveBeenCalled();

      act(() => renderer!.root.findByProps({ testID: 'tab-more' }).props.onPress());
      expect(onValueChange).toHaveBeenCalledWith('more');
      expect(mockHapticsSelection).not.toHaveBeenCalled();
      act(() => renderer!.update(renderBar('chat')));
      expect(renderIcon).not.toHaveBeenCalled();
    },
  );

  it('keeps the same scrub gesture when the selected tab changes', () => {
    const items = makeItems();
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    const gesture = renderer!.root.findByType('GestureDetector' as never).props.gesture;

    act(() => {
      renderer!.update(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="agents" />,
      );
    });

    expect(renderer!.root.findByType('GestureDetector' as never).props.gesture).toBe(gesture);
  });

  it.each(['row width', 'visible items'])(
    'recaptures only while the snapshot is missing after a change to %s',
    async (change) => {
      const items = makeItems();
      const onValueChange = jest.fn();
      act(() => {
        renderer = create(
          <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
        );
      });
      measureStrip();
      expect(renderer!.root.findByProps({ testID: 'dock-capture' })).toBeTruthy();
      await flushCaptureFrames();
      expect(mockMakeImageFromView).toHaveBeenCalledTimes(1);
      expect(renderer!.root.findAllByProps({ testID: 'dock-capture' })).toHaveLength(0);

      if (change === 'row width') {
        measureStrip(360);
      } else {
        act(() => {
          renderer!.update(
            <BottomTabBar
              items={makeItems({ drawings: {} })}
              onValueChange={onValueChange}
              testID="dock"
              value="chat"
            />,
          );
        });
      }
      expect(renderer!.root.findByProps({ testID: 'dock-capture' })).toBeTruthy();
      await flushCaptureFrames();
      expect(mockMakeImageFromView).toHaveBeenCalledTimes(2);
      expect(renderer!.root.findAllByProps({ testID: 'dock-capture' })).toHaveLength(0);
    },
  );

  it.each(['suppressed', 'reduced motion'])(
    'unmounts the canvas and skips capture while %s',
    async (mode) => {
      const items = makeItems();
      const onValueChange = jest.fn();
      act(() => {
        renderer = create(
          <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
        );
      });
      measureStrip();
      await flushCaptureFrames();
      expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(1);
      mockMakeImageFromView.mockClear();

      mockReducedMotion = mode === 'reduced motion';
      act(() => {
        renderer!.update(
          <BottomTabBar
            items={items}
            onValueChange={onValueChange}
            suppressIndicator={mode === 'suppressed'}
            testID="dock"
            value="chat"
          />,
        );
      });
      measureStrip(360);
      await flushCaptureFrames();

      expect(mockMakeImageFromView).not.toHaveBeenCalled();
      expect(renderer!.root.findAllByProps({ testID: 'dock-capture' })).toHaveLength(0);
      expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);
    },
  );

  it('skips offscreen capture when hidden while keeping an already-captured canvas warm across keyboard toggles', async () => {
    const items = makeItems();
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <BottomTabBar
          interactive={false}
          items={items}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    measureStrip();
    await flushCaptureFrames();
    expect(mockMakeImageFromView).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ testID: 'dock-capture' })).toHaveLength(0);
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);

    act(() => {
      renderer!.update(
        <BottomTabBar
          interactive
          items={items}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    await flushCaptureFrames();
    expect(mockMakeImageFromView).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(1);

    mockMakeImageFromView.mockClear();
    act(() => {
      renderer!.update(
        <BottomTabBar
          interactive={false}
          items={items}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    await flushCaptureFrames();
    expect(mockMakeImageFromView).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ testID: 'dock-capture' })).toHaveLength(0);
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(1);
  });

  it('snaps back to the committed tab when Reduce Motion interrupts a scrub', () => {
    const items = makeItems();
    const onValueChange = jest.fn();
    const bar = () => (
      <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />
    );
    act(() => {
      renderer = create(bar());
    });
    measureStrip();
    const start = getPillX();
    const handlers = getScrubHandlers();
    const event = { x: 330, velocityX: 200 };
    act(() => {
      handlers.onStart(event);
      handlers.onUpdate(event);
    });
    expect(getPillX()).not.toEqual(start);
    reanimated.withSpring.mockClear();
    reanimated.withTiming.mockClear();
    mockReducedMotion = true;
    act(() => renderer!.update(bar()));
    expect(getPillX()).toEqual(start);
    act(() => handlers.onFinalize(event, false));
    expect(reanimated.withSpring).not.toHaveBeenCalled();
    expect(reanimated.withTiming).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it.each(['onEnd', 'onFinalize'])(
    'returns to the committed tab when scrub is cancelled via %s',
    (callback) => {
      const onValueChange = jest.fn();
      act(() => {
        renderer = create(
          <BottomTabBar
            items={makeItems()}
            onValueChange={onValueChange}
            testID="dock"
            value="chat"
          />,
        );
      });
      measureStrip();
      const handlers = getScrubHandlers();
      const event = { x: 330, velocityX: 200 };
      act(() => {
        handlers.onStart(event);
        handlers.onUpdate(event);
      });
      expect(
        renderer!.root.findByProps({ testID: 'tab-more' }).props.accessibilityState.selected,
      ).toBe(true);
      expect(mockHapticsSelection).toHaveBeenCalledWith({ continuous: true });

      act(() => {
        if (callback === 'onEnd') handlers.onEnd(event, false);
        handlers.onFinalize(event, false);
      });

      expect(onValueChange).not.toHaveBeenCalled();
      expect(
        renderer!.root.findByProps({ testID: 'tab-chat' }).props.accessibilityState.selected,
      ).toBe(true);
      expect(getPillX()).toEqual([{ translateX: (354 / 3 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2 }]);
      for (const [, config] of reanimated.withSpring.mock.calls) {
        expect(config.reduceMotion).toBe('never');
      }
    },
  );

  it('realigns the pill when a slot disappears and the selected index stays zero', () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <BottomTabBar
          items={makeItems({ drawings: {} })}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    measureStrip();
    expect(getPillX()).toEqual([{ translateX: (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2 }]);

    act(() => {
      renderer!.update(
        <BottomTabBar
          items={makeItems()}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });

    expect(getPillX()).toEqual([{ translateX: (354 / 3 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2 }]);
    expect(reanimated.withSequence).not.toHaveBeenCalled();
  });

  it('uses only a matching snapshot and disposes the old image after replacement commits', async () => {
    const items = makeItems();
    const onValueChange = jest.fn();
    const nextImage = { dispose: jest.fn() };
    let committedImageAtDisposal: unknown;
    const previousImage = {
      dispose: jest.fn(() => {
        committedImageAtDisposal = mockCommittedImage;
      }),
    };
    mockMakeImageFromView.mockResolvedValueOnce(previousImage).mockResolvedValueOnce(nextImage);
    act(() => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();
    expect(renderer!.root.findByType('ImageShader' as never).props.image).toBe(previousImage);

    measureStrip(360);
    expect(renderer!.root.findAllByType('ImageShader' as never)).toHaveLength(0);
    expect(previousImage.dispose).not.toHaveBeenCalled();
    await flushCaptureFrames();

    expect(previousImage.dispose).toHaveBeenCalledTimes(1);
    expect(committedImageAtDisposal).toBe(nextImage);
    expect(nextImage.dispose).not.toHaveBeenCalled();
    act(() => renderer!.unmount());
    renderer = undefined;
    expect(nextImage.dispose).toHaveBeenCalledTimes(1);
  });

  it('disposes a late screenshot after the capture view is unmounted', async () => {
    const image = { dispose: jest.fn() };
    const capture = Promise.withResolvers<typeof image>();
    mockMakeImageFromView.mockReturnValueOnce(capture.promise);
    act(() => {
      renderer = create(
        <BottomTabBar items={makeItems()} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();
    expect(mockMakeImageFromView).toHaveBeenCalledTimes(1);
    act(() => renderer!.unmount());
    renderer = undefined;

    await act(async () => capture.resolve(image));
    expect(image.dispose).toHaveBeenCalledTimes(1);
  });

  it('draws only the moving capsule and bleed in a fixed canvas, reusing unchanged uniforms', async () => {
    act(() => {
      renderer = create(
        <BottomTabBar items={makeItems()} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const canvas = renderer!.root.findByType('Canvas' as never);
    const rect = canvas.findByType('Rect' as never);
    const uniforms = canvas.findByType('Shader' as never).props.uniforms;
    expect(canvas.props.style.width).toBe(354 + GLASS_LENS_BLEED_X * 2);
    expect(rect.props.rect.get().width).toBe(0);

    const handlers = getScrubHandlers();
    const event = { x: 177, velocityX: 350 };
    act(() => {
      handlers.onStart(event);
      handlers.onUpdate(event);
    });
    const halfWidth = ((BOTTOM_TAB_BAR_PILL_WIDTH + 10) * (1 + 350 / 4200)) / 2;
    expect(rect.props.rect.get()).toMatchObject({
      x: expect.closeTo(177 - halfWidth),
      width: expect.closeTo(2 * (halfWidth + GLASS_LENS_BLEED_X)),
    });
    const activeUniforms = uniforms.get();
    expect(uniforms.get()).toBe(activeUniforms);

    act(() => {
      handlers.onUpdate({ ...event, x: 0 });
    });
    expect(rect.props.rect.get().x).toBe(0);
    act(() => {
      handlers.onUpdate({ ...event, x: 354 });
    });
    const rightRect = rect.props.rect.get();
    expect(rightRect.x + rightRect.width).toBe(canvas.props.style.width);

    act(() => {
      handlers.onEnd(event, false);
    });
    expect(rect.props.rect.get().width).toBe(0);
  });

  it('supports renderItemWrapper, detached drag retention, preview slots, suppressIndicator, and reducedMotion', async () => {
    const renderItemWrapper = jest.fn((item: BottomTabBarItem, children: ReactNode) => (
      <View testID={`wrapped-${item.value}`}>{children}</View>
    ));

    act(() => {
      renderer = create(
        <BottomTabBar
          items={makeItems({
            agents: { detached: true },
            drawings: { isPreview: true },
          })}
          onValueChange={jest.fn()}
          renderItemWrapper={renderItemWrapper}
          suppressIndicator
          testID="dock"
          value="chat"
        />,
      );
    });

    const strip = renderer!.root.findByProps({ testID: 'dock-strip' });
    act(() => {
      strip.props.onLayout({ nativeEvent: { layout: { width: 354 } } });
    });

    await flushCaptureFrames();

    expect(renderer!.root.findByProps({ testID: 'dock-detached-agents' })).toBeTruthy();
    expect(renderer!.root.findByProps({ testID: 'wrapped-agents' })).toBeTruthy();
    expect(renderer!.root.findByProps({ testID: 'dock-preview-drawings' })).toBeTruthy();
    expect(renderer!.root.findByProps({ testID: 'dock-dashed-border-drawings' })).toBeTruthy();

    expect(
      readAnimatedStyle(renderer!.root.findByProps({ testID: 'dock-resting-wrapper' }).props.style)
        .opacity,
    ).toBe(0);
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);

    mockReducedMotion = true;
    const onValueChange = jest.fn();
    act(() => {
      renderer!.update(
        <BottomTabBar
          items={makeItems()}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    reanimated.withSequence.mockClear();
    reanimated.withSpring.mockClear();
    act(() => {
      renderer!.root.findByProps({ testID: 'tab-more' }).props.onPress();
    });
    expect(onValueChange).toHaveBeenCalledWith('more');
    expect(reanimated.withSequence).not.toHaveBeenCalled();
    expect(reanimated.withSpring).not.toHaveBeenCalled();
  });

  it('omits the loupe Canvas when Reduce Transparency is enabled', async () => {
    mockReducedTransparency = true;
    act(() => {
      renderer = create(
        <BottomTabBar items={makeItems()} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'dock-resting-pill' })).toBeTruthy();
  });

  it('defers rollback while host navigationPending stays true and reconciles immediately on rejection', async () => {
    const onValueChange = jest.fn();
    const items = makeItems({ drawings: {} });

    act(() => {
      renderer = create(
        <BottomTabBar
          items={items}
          navigationPending={false}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    jest.useFakeTimers();
    try {
      reanimated.withSpring.mockClear();

      act(() => {
        renderer!.root.findByProps({ testID: 'tab-more' }).props.onPress();
      });
      act(() => {
        jest.advanceTimersByTime(20);
      });
      expect(onValueChange).toHaveBeenCalledWith('more');

      // Host router marks navigation pending (e.g. Expo Router queue draining after local transition).
      act(() => {
        renderer!.update(
          <BottomTabBar
            items={items}
            navigationPending
            onValueChange={onValueChange}
            testID="dock"
            value="chat"
          />,
        );
      });
      reanimated.withSpring.mockClear();

      // Passing 320ms while host navigation is still in flight must not bounce back to 'chat'.
      act(() => {
        jest.advanceTimersByTime(500);
      });
      expect(reanimated.withSpring).not.toHaveBeenCalled();

      // Host commits the target tab and clears navigationPending: no bounce-back spring.
      act(() => {
        renderer!.update(
          <BottomTabBar
            items={items}
            navigationPending={false}
            onValueChange={onValueChange}
            testID="dock"
            value="more"
          />,
        );
      });
      expect(reanimated.withSpring).not.toHaveBeenCalled();

      // Next navigation is rejected when host clears navigationPending without changing value.
      act(() => {
        renderer!.root.findByProps({ testID: 'tab-chat' }).props.onPress();
      });
      act(() => {
        jest.advanceTimersByTime(20);
      });
      act(() => {
        renderer!.update(
          <BottomTabBar
            items={items}
            navigationPending
            onValueChange={onValueChange}
            testID="dock"
            value="more"
          />,
        );
      });
      reanimated.withSpring.mockClear();
      act(() => {
        jest.advanceTimersByTime(400);
      });
      expect(reanimated.withSpring).not.toHaveBeenCalled();

      act(() => {
        renderer!.update(
          <BottomTabBar
            items={items}
            navigationPending={false}
            onValueChange={onValueChange}
            testID="dock"
            value="more"
          />,
        );
      });
      const expectedMoreX = 3 * (354 / 4) + (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
      expect(reanimated.withSpring).toHaveBeenCalledWith(
        expectedMoreX,
        expect.objectContaining({ damping: 32, stiffness: 520 }),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('rolls touch glow, horizontal rim direction, and rubber-band pull on active capsule touch', async () => {
    act(() => {
      renderer = create(
        <BottomTabBar items={makeItems()} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const uniforms = renderer!.root.findByType('Shader' as never).props.uniforms;
    const handlers = getScrubHandlers();
    const startPillX = (getPillX() as [{ translateX: number }])[0].translateX;
    const pillCenterX = startPillX + BOTTOM_TAB_BAR_PILL_WIDTH / 2;
    const baseCenterX = GLASS_LENS_BLEED_X + pillCenterX;
    const baseCenterY = GLASS_LENS_BLEED_Y + BOTTOM_TAB_BAR_ROW_HEIGHT / 2;

    reanimated.withSpring.mockClear();
    act(() => {
      handlers.onTouchesDown({ changedTouches: [{ x: pillCenterX + 20, y: 24 }] });
    });
    const touched = uniforms.get();
    expect(touched.uLensProgress).toBe(1);
    expect((touched.uTouch as [number, number, number])[0]).toBeGreaterThan(0.4);
    expect((touched.uTouch as [number, number, number])[2]).toBe(0.8);
    expect((touched.uCenter as [number, number])[0]).toBeCloseTo(baseCenterX);
    expect((touched.uHalfSize as [number, number])[0]).toBeCloseTo(
      (BOTTOM_TAB_BAR_PILL_WIDTH + 10) / 2,
    );
    expect((touched.uHalfSize as [number, number])[1]).toBeCloseTo(
      (BOTTOM_TAB_BAR_PILL_HEIGHT + 7) / 2,
    );
    expect(reanimated.withSpring).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ damping: 9.6, stiffness: 256, reduceMotion: 'never' }),
    );
    expect(reanimated.withSpring).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ damping: 5.7, stiffness: 121, reduceMotion: 'never' }),
    );

    act(() => {
      handlers.onTouchesMove({ changedTouches: [{ x: pillCenterX + 36, y: 32 }] });
    });
    const moved = uniforms.get();
    expect((moved.uCenter as [number, number])[0]).toBeCloseTo(baseCenterX);
    expect((moved.uCenter as [number, number])[1]).toBeCloseTo(baseCenterY);
    expect((moved.uTouch as [number, number, number])[0]).toBeGreaterThan(0.5);
    expect((moved.uTouch as [number, number, number])[1]).toBeGreaterThan(0);

    reanimated.withSpring.mockClear();
    act(() => {
      handlers.onTouchesUp({ changedTouches: [{ x: pillCenterX + 36, y: 32 }] });
    });
    const settled = uniforms.get();
    expect(settled.uLensProgress).toBe(0);
    expect(settled.uTouch).toEqual([0, 0, 0]);
    expect(settled.uHalfSize).toEqual([0, 0]);
    expect(settled.uCenter).toEqual([GLASS_LENS_BLEED_X, GLASS_LENS_BLEED_Y]);
    expect(reanimated.withSpring).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ damping: 9.6, stiffness: 256, reduceMotion: 'never' }),
    );
    expect(reanimated.withSpring).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ damping: 5.7, stiffness: 121, reduceMotion: 'never' }),
    );
  });

  it('moves and blooms the loupe on inactive tab touch-down, commits directly on release, and dedups trailing onPress', async () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <BottomTabBar
          items={makeItems()}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const uniforms = renderer!.root.findByType('Shader' as never).props.uniforms;
    const handlers = getScrubHandlers();
    const slotWidth = 354 / 3;
    const targetMoreX = 2 * slotWidth + (slotWidth - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    const moreTouchX = 2 * slotWidth + slotWidth / 2;

    reanimated.withSequence.mockClear();
    act(() => {
      handlers.onTouchesDown({ changedTouches: [{ x: moreTouchX, y: 24 }] });
    });
    expect(onValueChange).not.toHaveBeenCalled();
    expect(uniforms.get().uLensProgress).toBe(1);
    expect((uniforms.get().uTouch as [number, number, number])[2]).toBe(0.8);
    expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(targetMoreX);

    // onTouchesUp commits 'more' directly even without onPress; trailing onPress is deduplicated
    // with zero double-bounce and zero JS-thread SharedValue reads.
    reanimated.withSequence.mockClear();
    const moreTab = renderer!.root.findByProps({ testID: 'tab-more' });
    act(() => {
      handlers.onTouchesUp({ changedTouches: [{ x: moreTouchX, y: 24 }] });
      mockSharedValueGet.mockClear();
      moreTab.props.onPress();
    });
    expect(mockSharedValueGet).not.toHaveBeenCalled();
    expect(reanimated.withSequence).not.toHaveBeenCalled();
    expect(mockHapticsSelection).toHaveBeenCalledTimes(1);
    expect(onValueChange).not.toHaveBeenCalled();

    await flushAnimationFrame();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith('more');
  });

  it('commits on release even when Pressable.onPress never fires', async () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <BottomTabBar
          items={makeItems()}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const handlers = getScrubHandlers();
    const slotWidth = 354 / 3;
    const moreTouchX = 2 * slotWidth + slotWidth / 2;

    act(() => {
      handlers.onTouchesDown({ changedTouches: [{ x: moreTouchX, y: 24 }] });
      handlers.onTouchesUp({ changedTouches: [{ x: moreTouchX, y: 24 }] });
    });

    await flushAnimationFrame();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith('more');
    expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(
      2 * slotWidth + (slotWidth - BOTTOM_TAB_BAR_PILL_WIDTH) / 2,
    );
  });

  it('snaps the loupe back to the active tab on cancel or off-strip release without navigating', async () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <BottomTabBar
          items={makeItems()}
          onValueChange={onValueChange}
          testID="dock"
          value="chat"
        />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const uniforms = renderer!.root.findByType('Shader' as never).props.uniforms;
    const handlers = getScrubHandlers();
    const slotWidth = 354 / 3;
    const chatX = (slotWidth - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    const moreX = 2 * slotWidth + (slotWidth - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    const moreTouchX = 2 * slotWidth + slotWidth / 2;

    // Case 1: onTouchesCancelled
    act(() => {
      handlers.onTouchesDown({ changedTouches: [{ x: moreTouchX, y: 24 }] });
    });
    expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(moreX);
    act(() => {
      handlers.onTouchesCancelled();
    });
    expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(chatX);
    expect(uniforms.get().uLensProgress).toBe(0);
    expect(onValueChange).not.toHaveBeenCalled();

    // Case 2: release outside strip bounds
    act(() => {
      handlers.onTouchesDown({ changedTouches: [{ x: moreTouchX, y: 24 }] });
    });
    expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(moreX);
    act(() => {
      handlers.onTouchesUp({ changedTouches: [{ x: moreTouchX, y: -40 }] });
    });
    expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(chatX);
    expect(uniforms.get().uLensProgress).toBe(0);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('ignores touches outside [0, rowHeight] or on disabled/preview slots without blooming GlassLens or moving pillX', async () => {
    const items = makeItems({ agents: { disabled: true } });
    act(() => {
      renderer = create(
        <BottomTabBar items={items} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const uniforms = renderer!.root.findByType('Shader' as never).props.uniforms;
    const handlers = getScrubHandlers();
    const startPillX = (getPillX() as [{ translateX: number }])[0].translateX;
    const slotWidth = 354 / 3;

    for (const y of [-4, 54]) {
      act(() => {
        handlers.onTouchesDown({ changedTouches: [{ x: 100, y }] });
      });
      expect(uniforms.get().uLensProgress).toBe(0);
      expect(uniforms.get().uTouch).toEqual([0, 0, 0]);
      expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(startPillX);
    }

    act(() => {
      handlers.onTouchesDown({ changedTouches: [{ x: slotWidth + slotWidth / 2, y: 24 }] });
    });
    expect(uniforms.get().uLensProgress).toBe(0);
    expect(uniforms.get().uTouch).toEqual([0, 0, 0]);
    expect((getPillX() as [{ translateX: number }])[0].translateX).toBeCloseTo(startPillX);
  });

  it('applies volume-preserving squash-and-stretch and clamped vertical micro-pull during scrub', async () => {
    act(() => {
      renderer = create(
        <BottomTabBar items={makeItems()} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();

    const uniforms = renderer!.root.findByType('Shader' as never).props.uniforms;
    const handlers = getScrubHandlers();
    const startEvent = { translationY: 0, x: 177, velocityX: 0 };
    act(() => {
      handlers.onStart(startEvent);
      handlers.onUpdate(startEvent);
    });
    const baseHalfSize = uniforms.get().uHalfSize as [number, number];
    const baseCenterY = (uniforms.get().uCenter as [number, number])[1];

    const dragEvent = { translationY: 120, x: 177, velocityX: 1100 };
    act(() => {
      handlers.onUpdate(dragEvent);
    });
    const stretched = uniforms.get();
    const stretchedHalfSize = stretched.uHalfSize as [number, number];
    const expectedStretch = Math.min(0.12, 1100 / 4200);
    expect(stretchedHalfSize[0]).toBeCloseTo(baseHalfSize[0] * (1 + expectedStretch));
    expect(stretchedHalfSize[1]).toBeCloseTo(baseHalfSize[1] / Math.sqrt(1 + expectedStretch));
    expect(stretchedHalfSize[1]).toBeLessThan(baseHalfSize[1]);
    expect((stretched.uCenter as [number, number])[1] - baseCenterY).toBeGreaterThan(0);
    expect((stretched.uCenter as [number, number])[1] - baseCenterY).toBeLessThanOrEqual(2.5);

    act(() => handlers.onEnd(dragEvent, false));
    expect(uniforms.get().uLensProgress).toBe(0);
    expect(uniforms.get().uHalfSize).toEqual([0, 0]);
    expect(uniforms.get().uCenter).toEqual([GLASS_LENS_BLEED_X, GLASS_LENS_BLEED_Y]);
  });

  it('suppresses lens canvas under Reduce Transparency and resets touch pull under Reduce Motion', async () => {
    mockReducedTransparency = true;
    act(() => {
      renderer = create(
        <BottomTabBar items={makeItems()} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    measureStrip();
    await flushCaptureFrames();
    expect(renderer!.root.findAllByType('Canvas' as never)).toHaveLength(0);

    const handlers = getScrubHandlers();
    const restingWrapper = renderer!.root.findByProps({ testID: 'dock-resting-wrapper' });
    const startPillX = (getPillX() as [{ translateX: number }])[0].translateX;
    const pillCenterX = startPillX + BOTTOM_TAB_BAR_PILL_WIDTH / 2;
    act(() => {
      handlers.onTouchesDown({ changedTouches: [{ x: pillCenterX + 16, y: 24 }] });
    });
    const pulled = readAnimatedStyle(restingWrapper.props.style);
    expect(pulled).toMatchObject({
      opacity: 1,
      transform: [
        { translateX: startPillX },
        { translateY: 0 },
        { scaleX: expect.closeTo((BOTTOM_TAB_BAR_PILL_WIDTH + 10) / BOTTOM_TAB_BAR_PILL_WIDTH) },
        { scaleY: expect.closeTo((BOTTOM_TAB_BAR_PILL_HEIGHT + 7) / BOTTOM_TAB_BAR_PILL_HEIGHT) },
      ],
    });

    mockReducedMotion = true;
    act(() => {
      renderer!.update(
        <BottomTabBar items={makeItems()} onValueChange={jest.fn()} testID="dock" value="chat" />,
      );
    });
    const reset = readAnimatedStyle(restingWrapper.props.style);
    expect(reset).toMatchObject({
      opacity: 1,
      transform: [{ translateX: startPillX }],
    });
  });
});
