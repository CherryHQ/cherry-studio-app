import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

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
const mockAnimatedStyles = new WeakMap<object, () => Record<string, unknown>>();
let mockReducedMotion = false;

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
  ImageShader: ({ children, ...props }: { children?: ReactNode }) => {
    const React = jest.requireActual('react');
    return React.createElement('ImageShader', props, children);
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
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));

jest.mock('react-native-gesture-handler', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Gesture: {
      Pan: () => {
        const chain: object = new Proxy(
          {},
          {
            get: () => () => chain,
          },
        );
        return chain;
      },
    },
    GestureDetector: ({ children }: { children?: ReactNode }) =>
      createElement('GestureDetector', null, children),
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
    ReduceMotion: { System: 'system' },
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

describe('BottomTabBar.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockReducedMotion = false;
    mockMakeImageFromView.mockResolvedValue({ dispose: mockDisposeSnapshot });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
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
      expect.arrayContaining(['h-[48px]', 'w-full', 'flex-row', 'px-6']),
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

  it('drives GPU SkSL loupe bloom and spring slide on tap cleanly on the UI thread', async () => {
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

    const moreTab = renderer!.root.findByProps({ testID: 'tab-more' });
    act(() => {
      moreTab.props.onPress();
    });

    const targetMoreX = 3 * (354 / 4) + (354 / 4 - BOTTOM_TAB_BAR_PILL_WIDTH) / 2;
    expect(mockHapticsSelection).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith('more');
    expect(reanimated.withSpring).toHaveBeenCalledWith(
      targetMoreX,
      expect.objectContaining({ damping: 32, stiffness: 520 }),
    );
    expect(reanimated.withSequence).toHaveBeenCalled();
    expect(reanimated.withDelay).toHaveBeenCalledWith(140, 0);

    act(() => {
      renderer!.update(
        <BottomTabBar items={items} onValueChange={onValueChange} testID="dock" value="more" />,
      );
    });

    const loupeIcons = renderer!.root.findByProps({ testID: 'dock-loupe-icons' });
    expect(readAnimatedStyle(loupeIcons.props.style).transform).toEqual([
      { translateX: -targetMoreX },
    ]);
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
});
