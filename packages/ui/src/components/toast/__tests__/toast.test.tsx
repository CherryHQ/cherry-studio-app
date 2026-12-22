import { type ReactNode, useLayoutEffect } from 'react';
import { Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Portal } from '../../portal';
import { ToastProvider, useToast } from '../toast';

let mockReducedMotion = true;
let mockReducedTransparency = false;
let mockSupportsLiquidGlass = false;

jest.mock('../../../materials/glass-capability', () => ({
  supportsLiquidGlass: () => mockSupportsLiquidGlass,
}));
jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => mockReducedTransparency,
}));

jest.mock('../../button', () => ({
  Button: (props: object) => jest.requireActual('react').createElement('Action', props),
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardStickyView: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 16, top: 24 }),
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useSharedValue: (initial: number) => {
      let current = initial;
      return {
        get: () => current,
        set: (next: number) => {
          current = next;
        },
      };
    },
    withSpring: (target: number) => target,
    withTiming: (target: number) => target,
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = () => {
    const gesture: object = new Proxy(
      {},
      {
        get: () => () => gesture,
      },
    );
    return gesture;
  };
  return {
    Gesture: { Pan: chain },
    GestureDetector: ({ children }: { children: unknown }) => children,
  };
});
jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

let toast: ReturnType<typeof useToast>['toast'];

function Probe() {
  const current = useToast();
  useLayoutEffect(() => {
    toast = current.toast;
  });
  return null;
}

describe('Toast', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    mockReducedMotion = true;
    mockReducedTransparency = false;
    mockSupportsLiquidGlass = false;
    jest.useRealTimers();
  });

  test('an action dismisses its own toast before invoking the selected action, without touching others', () => {
    const calls: string[] = [];
    const enable = jest.fn(() => calls.push('enable'));
    const ignore = jest.fn();

    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <Portal.Provider>
          <ToastProvider>
            <Probe />
          </ToastProvider>
        </Portal.Provider>,
      );
    });

    let id!: string;
    act(() => {
      id = toast.show({
        label: 'Hint',
        actions: [
          { label: 'Enable', onPress: enable },
          { label: 'Ignore', onPress: ignore },
        ],
      });
    });

    expect(id).toBeTruthy();
    const actions = tree.root.findAllByType('Action' as any);
    expect(actions).toHaveLength(2);
    expect(actions[0]?.props.shape).toBe('pill');

    act(() => actions[0]?.props.onPress());
    calls.push('after');
    expect(enable).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['enable', 'after']);
    expect(ignore).not.toHaveBeenCalled();
    expect(tree.root.findAllByType('Action' as any)).toHaveLength(0);

    act(() => tree.unmount());
  });

  test('auto-dismisses after duration and supports explicit hide', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <Portal.Provider>
          <ToastProvider>
            <Probe />
          </ToastProvider>
        </Portal.Provider>,
      );
    });

    act(() => {
      toast.show({ duration: 1500, label: 'Copied' });
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Copied')).toBe(
      true,
    );

    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Copied')).toBe(
      false,
    );

    let persistentId = '';
    act(() => {
      persistentId = toast.show({ duration: 0, label: 'Syncing' });
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Syncing')).toBe(
      true,
    );

    act(() => {
      toast.hide(persistentId);
    });
    expect(tree.root.findAllByType(Text).some((node) => node.props.children === 'Syncing')).toBe(
      false,
    );

    act(() => tree.unmount());
  });

  test('stacks up to 3 toasts per placement, deduplicates identical labels, and separates top/bottom', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <Portal.Provider>
          <ToastProvider>
            <Probe />
          </ToastProvider>
        </Portal.Provider>,
      );
    });

    const visibleLabels = () => tree.root.findAllByType(Text).map((node) => node.props.children);

    act(() => {
      toast.show({ label: 'One', placement: 'top' });
      toast.show({ label: 'Two', placement: 'top' });
      toast.show({ label: 'Three', placement: 'top' });
      toast.show({ label: 'Four', placement: 'top' });
      toast.show({ label: 'Four', placement: 'top' });
      toast.show({ label: 'BottomMsg', placement: 'bottom' });
    });

    const labels = visibleLabels();
    expect(labels).not.toContain('One');
    expect(labels).toContain('Two');
    expect(labels).toContain('Three');
    expect(labels.filter((l) => l === 'Four')).toHaveLength(1);
    expect(labels).toContain('BottomMsg');
    // Newest top toast renders last inside the top stack so it paints on top.
    const topOrder = labels.filter((l) => l !== 'BottomMsg');
    expect(topOrder[topOrder.length - 1]).toBe('Four');

    act(() => tree.unmount());
  });

  test('keeps outer toast wrapper opaque on iOS 26+ Liquid Glass while opening', () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    mockReducedMotion = false;
    mockReducedTransparency = false;
    mockSupportsLiquidGlass = true;
    try {
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(
          <Portal.Provider>
            <ToastProvider>
              <Probe />
            </ToastProvider>
          </Portal.Provider>,
        );
      });

      act(() => {
        toast.show({ label: 'Glass toast' });
      });

      const liveRegion = tree.root.findByProps({ accessibilityLiveRegion: 'polite' });
      expect(liveRegion.props.style.opacity).toBe(1);
      act(() => tree.unmount());
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });

  test('exposes accessible stack toggle without nesting dismiss or action buttons', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <Portal.Provider>
          <ToastProvider>
            <Probe />
          </ToastProvider>
        </Portal.Provider>,
      );
    });

    act(() => {
      toast.show({ label: 'Older' });
      toast.show({
        actions: [{ label: 'Retry', onPress: jest.fn() }],
        dismissLabel: 'Dismiss',
        label: 'Newest',
      });
    });

    const toggle = tree.root.findByProps({
      accessibilityLabel: 'Newest',
      accessibilityRole: 'button',
    });
    expect(toggle.props.accessibilityState).toEqual({ expanded: false });
    expect(toggle.findAllByProps({ accessibilityLabel: 'Dismiss' })).toHaveLength(0);
    expect(toggle.findAllByType('Action' as never)).toHaveLength(0);

    act(() => {
      toggle.props.onPress();
    });
    expect(
      tree.root.findByProps({ accessibilityLabel: 'Newest', accessibilityRole: 'button' }).props
        .accessibilityState,
    ).toEqual({ expanded: true });

    act(() => tree.unmount());
  });
});
