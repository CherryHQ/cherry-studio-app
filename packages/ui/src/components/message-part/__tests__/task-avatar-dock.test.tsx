import { Profiler } from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TaskAvatarDock, type TaskAvatarDockItem } from '../components/task-avatar-dock';

const mockSpringFinishers: ((finished?: boolean) => void)[] = [];
const mockTimingFinishers: ((finished?: boolean) => void)[] = [];
const mockSpringTargets: number[] = [];
const mockSharedOpacityHistory: number[] = [];
let mockReducedMotion = false;

jest.mock('@ui/haptics', () => ({ haptics: { light: jest.fn() } }));
jest.mock('@ui/motion-preferences', () => ({
  useAmbientMotion: (active = true) => active && !mockReducedMotion,
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('@ui/components/background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('@ui/components/surface/surface-frame', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    SurfaceFrame: ({
      children,
      cornerRadius,
      style,
    }: {
      children?: React.ReactNode;
      cornerRadius: number;
      style?: object;
    }) =>
      createElement(View, { cornerRadius, style, testID: 'task-avatar-circle-surface' }, children),
  };
});
jest.mock('@ui/components/tactile-pressable', () => ({
  useTactilePress: () => ({
    animatedStyle: {},
    handlePressIn: jest.fn(),
    handlePressOut: jest.fn(),
  }),
}));
jest.mock('@cherrystudio/app-icons/icons/monitor', () => () => null);
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: {
      linear: 'linear',
      bezier: () => 'bezier',
    },
    ReduceMotion: { System: 'system', Never: 'never' },
    cancelAnimation: jest.fn(),
    useSharedValue: <T,>(initial: T) => {
      const ref = useRef(initial);
      return {
        get: () => ref.current,
        set: (next: T) => {
          ref.current = next;
        },
      };
    },
    useAnimatedStyle: (factory: () => { opacity?: number }) => {
      const style = factory();
      if (typeof style.opacity === 'number') mockSharedOpacityHistory.push(style.opacity);
      return style;
    },
    withSpring: (target: number, _config?: object, onFinish?: (finished?: boolean) => void) => {
      mockSpringTargets.push(target);
      if (onFinish) mockSpringFinishers.push(onFinish);
      return target;
    },
    withTiming: (target: number, _config?: object, onFinish?: (finished?: boolean) => void) => {
      if (onFinish) mockTimingFinishers.push(onFinish);
      return target;
    },
  };
});

function makeItem(
  id: string,
  state: TaskAvatarDockItem['state'] = 'running',
  onPress = jest.fn(),
): TaskAvatarDockItem {
  return {
    id,
    accessibilityLabel: `Open ${id}`,
    avatarKey: '',
    onPress,
    state,
    testID: `avatar-${id}`,
  };
}

describe('TaskAvatarDock', () => {
  let renderer: ReactTestRenderer | undefined;
  const originalWindow = Dimensions.get('window');

  beforeEach(() => {
    mockReducedMotion = false;
    mockSpringFinishers.length = 0;
    mockTimingFinishers.length = 0;
    mockSpringTargets.length = 0;
    mockSharedOpacityHistory.length = 0;
    Dimensions.set({ window: { fontScale: 1, height: 812, scale: 3, width: 375 } });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    Dimensions.set({ window: originalWindow });
  });

  function renderDock(items: readonly TaskAvatarDockItem[], onRender?: jest.Mock) {
    const content = (
      <TaskAvatarDock accessibilityLabel="Desktop tasks" items={items} testID="dock" />
    );
    const tree = onRender ? (
      <Profiler id="task-avatar-dock" onRender={onRender}>
        {content}
      </Profiler>
    ) : (
      content
    );
    act(() => {
      if (renderer) renderer.update(tree);
      else renderer = create(tree);
    });
  }

  test('preserves the mounted button instance for a visible downward spring exit and keeps row 1 clear of ScrollToBottomButton', () => {
    const task = makeItem('t1');
    renderDock([task]);
    const dockNode = renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.testID === 'dock',
    );
    // At 375pt width, centered ScrollToBottomButton (36pt) starts at 169.5pt.
    // Row maxWidth (including 16pt left inset) stays below 169.5pt so 4+ buttons wrap upward.
    expect(StyleSheet.flatten(dockNode.props.style).maxWidth).toBeLessThan(169.5);

    const surfaces = renderer!.root.findAll(
      (node) => typeof node.type === 'string' && node.props.testID === 'task-avatar-circle-surface',
    );
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.props.cornerRadius).toBe(20);

    const initialSlotButton = renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.testID === 'avatar-t1',
    );
    // After entering, opacity is 1 on the live slot instance.
    mockSharedOpacityHistory.length = 0;

    // Task completes and leaves active items: SAME mounted instance stays visible at opacity 1 on the exit transition frame before animating to 0.
    renderDock([]);
    const exitingSlotButton = renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.testID === 'avatar-t1',
    );
    expect(exitingSlotButton).toBe(initialSlotButton);
    expect(mockSharedOpacityHistory[0]).toBe(1);
    expect(mockSpringTargets).toContain(56);
    expect(mockSpringFinishers).toHaveLength(1);

    // Once the downward spring finishes, the slot and dock unmount completely.
    act(() => mockSpringFinishers[0]!(true));
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'dock',
      ),
    ).toHaveLength(0);
  });

  test('ignores stale exit callbacks after re-entry and a second exit, and respects reduced motion', () => {
    const onPress = jest.fn();
    renderDock([makeItem('t1', 'running', onPress)]);
    renderDock([]);
    expect(mockSpringFinishers).toHaveLength(1);
    const firstExitFinisher = mockSpringFinishers[0]!;

    // Resurfacing mid-exit cancels the first exit and starts a fresh second exit later.
    renderDock([makeItem('t1', 'attention', onPress)]);
    renderDock([]);
    expect(mockSpringFinishers).toHaveLength(2);
    const secondExitFinisher = mockSpringFinishers[1]!;

    // Stale callback from exit #1 must not prematurely evict exit #2.
    act(() => firstExitFinisher(true));
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'avatar-t1',
      ),
    ).toHaveLength(1);

    // Completing exit #2 removes it cleanly.
    act(() => secondExitFinisher(true));
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'dock',
      ),
    ).toHaveLength(0);

    // Under reduced motion, exit fades from opacity 1 -> 0 without downward spring translation.
    mockReducedMotion = true;
    mockSpringTargets.length = 0;
    mockTimingFinishers.length = 0;
    renderDock([makeItem('t2', 'running', onPress)]);
    renderDock([]);
    expect(mockSpringTargets).not.toContain(56);
    expect(mockTimingFinishers.length).toBeGreaterThanOrEqual(1);
    act(() => mockTimingFinishers.at(-1)!(true));
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'dock',
      ),
    ).toHaveLength(0);
  });

  test('skips redundant state updates when a new items array has identical active entries', () => {
    const onPress = jest.fn();
    const onRender = jest.fn();
    renderDock([makeItem('t1', 'running', onPress)], onRender);
    onRender.mockClear();

    renderDock([makeItem('t1', 'running', onPress)], onRender);
    // One commit for parent update, zero extra render-phase state-transition commits.
    expect(onRender).toHaveBeenCalledTimes(1);
  });
});
