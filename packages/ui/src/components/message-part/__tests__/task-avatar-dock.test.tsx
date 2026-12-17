import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TaskAvatarDock, type TaskAvatarDockItem } from '../components/task-avatar-dock';

const mockSpringFinishers: ((finished?: boolean) => void)[] = [];
const mockTimingFinishers: ((finished?: boolean) => void)[] = [];
const mockSpringTargets: number[] = [];
let mockReducedMotion = false;

jest.mock('../../../haptics', () => ({ haptics: { light: jest.fn() } }));
jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: (active = true) => active && !mockReducedMotion,
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('../../surface/surface-frame/surface-frame', () => {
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
jest.mock('../../tactile-pressable', () => ({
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
    useAnimatedStyle: (factory: () => object) => factory(),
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

function makeItem(id: string, state: TaskAvatarDockItem['state'] = 'running'): TaskAvatarDockItem {
  return {
    id,
    accessibilityLabel: `Open ${id}`,
    onPress: jest.fn(),
    state,
    testID: `avatar-${id}`,
  };
}

describe('TaskAvatarDock', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockReducedMotion = false;
    mockSpringFinishers.length = 0;
    mockTimingFinishers.length = 0;
    mockSpringTargets.length = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function renderDock(items: readonly TaskAvatarDockItem[]) {
    const tree = <TaskAvatarDock accessibilityLabel="Desktop tasks" items={items} testID="dock" />;
    act(() => {
      if (renderer) renderer.update(tree);
      else renderer = create(tree);
    });
  }

  test('drops finished avatars downward with spring physics before unmounting the dock', () => {
    const task = makeItem('t1');
    renderDock([task]);
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'avatar-t1',
      ),
    ).toHaveLength(1);

    // Each active button renders inside its own circular SurfaceFrame without a bar background.
    const surfaces = renderer!.root.findAll(
      (node) => typeof node.type === 'string' && node.props.testID === 'task-avatar-circle-surface',
    );
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.props.cornerRadius).toBe(20);

    // Task completes and leaves active items: stays mounted during downward physics drop.
    renderDock([]);
    expect(mockSpringTargets).toContain(56);
    expect(mockSpringFinishers).toHaveLength(1);
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'avatar-t1',
      ),
    ).toHaveLength(1);

    // Once the downward spring finishes, the slot and dock unmount completely.
    act(() => mockSpringFinishers[0]!(true));
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'dock',
      ),
    ).toHaveLength(0);
  });

  test('cancels downward exit when an item becomes active again mid-flight and respects reduced motion', () => {
    const task = makeItem('t1');
    renderDock([task]);
    renderDock([]);
    expect(mockSpringFinishers).toHaveLength(1);

    // Resurfacing mid-exit cancels unmount even if the stale exit callback fires.
    renderDock([makeItem('t1', 'attention')]);
    act(() => mockSpringFinishers[0]!(true));
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'avatar-t1',
      ),
    ).toHaveLength(1);

    // Under reduced motion, exit fades without downward translation.
    mockReducedMotion = true;
    mockSpringTargets.length = 0;
    mockTimingFinishers.length = 0;
    renderDock([]);
    expect(mockSpringTargets).not.toContain(56);
    expect(mockTimingFinishers).toHaveLength(1);
    act(() => mockTimingFinishers[0]!(true));
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'dock',
      ),
    ).toHaveLength(0);
  });
});
