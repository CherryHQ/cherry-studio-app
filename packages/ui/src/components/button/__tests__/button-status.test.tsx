import type { ReactNode } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Button } from '../control';

const mockAnimatedStyles = new WeakMap<object, () => Record<string, unknown>>();

function readAnimatedStyle(style: unknown): Record<string, unknown> {
  if (style && typeof style === 'object') {
    const updater = mockAnimatedStyles.get(style);
    if (updater) return updater();
    return style as Record<string, unknown>;
  }
  return {};
}

const mockHaptics = {
  error: jest.fn(),
  selection: jest.fn(),
  success: jest.fn(),
};
const mockTriggerHaptic = jest.fn();

jest.mock('@ui/haptics', () => ({
  haptics: {
    error: () => mockHaptics.error(),
    selection: () => mockHaptics.selection(),
    success: () => mockHaptics.success(),
  },
  triggerHaptic: (intent: unknown) => mockTriggerHaptic(intent),
}));

jest.mock('@ui/components/loading/spinner', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    Spinner: (props: object) => React.createElement(NativeView, { ...props, testID: 'spinner' }),
  };
});

jest.mock('@cherrystudio/app-icons/icons/check', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return function MockCheck(props: object) {
    return React.createElement(NativeView, { ...props, testID: 'status-check-icon' });
  };
});

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return function MockChevron(props: object) {
    return React.createElement(NativeView, { ...props, testID: 'status-chevron-icon' });
  };
});

jest.mock('@cherrystudio/app-icons/icons/circle-alert', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return function MockAlert(props: object) {
    return React.createElement(NativeView, { ...props, testID: 'status-alert-icon' });
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn(() => ({ color: '#ffffff' })),
}));

jest.mock('react-native-gesture-handler', () => ({
  Pressable: 'GesturePressable',
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  const useSharedValue = (initialValue: number) => {
    const ref = React.useRef(null) as {
      current: { get: () => number; set: (next: number) => void; value: number } | null;
    };
    ref.current ??= {
      get() {
        return this.value;
      },
      set(next: number) {
        this.value = next;
      },
      value: initialValue,
    };
    return ref.current;
  };

  return {
    __esModule: true,
    cancelAnimation: jest.fn(),
    default: {
      View: ({ children, ...props }: { children?: ReactNode }) =>
        React.createElement(NativeView, props, children),
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    LayoutAnimationConfig: ({ children }: { children?: ReactNode }) => children,
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => Record<string, unknown>) => {
      const style = {};
      mockAnimatedStyles.set(style, factory);
      return style;
    },
    useReducedMotion: () => false,
    useSharedValue,
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

const labels = {
  error: 'Retry deploy',
  idle: 'Deploy',
  pending: 'Deploying...',
  success: 'Deployed',
};

describe('Button.Status', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(async () => false);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  it('transitions cleanly across idle -> pending -> success -> error and fires semantic haptics', async () => {
    const onPress = jest.fn();

    await act(async () => {
      renderer = create(
        <Button.Status labels={labels} onPress={onPress} status="idle" testID="status-btn" />,
      );
    });

    expect(renderer!.root.findByType(Text).props.children).toBe('Deploy');
    expect(renderer!.root.findByProps({ testID: 'status-chevron-icon' })).toBeDefined();

    const pressable = renderer!.root.find(
      (node) =>
        node.type !== Button.Status &&
        node.type !== Button &&
        node.props.testID === 'status-btn' &&
        typeof node.props.onPress === 'function',
    );
    act(() => {
      pressable.props.onPress({});
    });
    expect(onPress).toHaveBeenCalledTimes(1);

    await act(async () => {
      renderer!.update(
        <Button.Status labels={labels} onPress={onPress} status="pending" testID="status-btn" />,
      );
    });
    expect(renderer!.root.findByType(Text).props.children).toBe('Deploying...');
    expect(renderer!.root.findByProps({ testID: 'spinner' })).toBeDefined();
    expect(
      renderer!.root.find(
        (node) =>
          node.type !== Button.Status &&
          node.type !== Button &&
          node.props.testID === 'status-btn' &&
          node.props.accessibilityState !== undefined,
      ).props.accessibilityState,
    ).toMatchObject({ busy: true, disabled: true });

    await act(async () => {
      renderer!.update(
        <Button.Status labels={labels} onPress={onPress} status="success" testID="status-btn" />,
      );
    });
    expect(renderer!.root.findByType(Text).props.children).toBe('Deployed');
    expect(renderer!.root.findByProps({ testID: 'status-check-icon' })).toBeDefined();
    expect(mockHaptics.success).toHaveBeenCalledTimes(1);

    await act(async () => {
      renderer!.update(
        <Button.Status labels={labels} onPress={onPress} status="error" testID="status-btn" />,
      );
    });
    expect(renderer!.root.findByType(Text).props.children).toBe('Retry deploy');
    expect(renderer!.root.findByProps({ testID: 'status-alert-icon' })).toBeDefined();
    expect(mockHaptics.error).toHaveBeenCalledTimes(1);
    expect(
      renderer!.root.find(
        (node) =>
          node.type !== Button.Status &&
          node.type !== Button &&
          node.props.testID === 'status-btn' &&
          node.props.disabled !== undefined,
      ).props.disabled,
    ).toBe(false);
  });

  it('inherits Button.Label variant/size/underline styles and resets arrow offset when leaving idle', async () => {
    await act(async () => {
      renderer = create(
        <Button.Status
          labels={labels}
          size="lg"
          status="idle"
          testID="link-status-btn"
          underline
          variant="link"
        />,
      );
    });

    const label = renderer!.root.findByType(Text);
    expect(label.props.className).toContain('text-link');
    expect(label.props.className).toContain('text-base font-semibold');
    expect(label.props.className).toContain('underline');

    const pressable = renderer!.root.find(
      (node) =>
        node.type !== Button.Status &&
        node.type !== Button &&
        node.props.testID === 'link-status-btn' &&
        typeof node.props.onPressIn === 'function',
    );
    const findArrowContainer = () =>
      renderer!.root.find(
        (node) =>
          Array.isArray(readAnimatedStyle(node.props.style).transform) &&
          'translateX' in
            ((readAnimatedStyle(node.props.style).transform as Record<string, unknown>[])[0] ??
              {}) &&
          node.findAllByProps({ testID: 'status-chevron-icon' }).length > 0,
      );

    act(() => {
      pressable.props.onPressIn({});
    });
    expect(readAnimatedStyle(findArrowContainer().props.style)).toEqual({
      transform: [{ translateX: -2.5 }],
    });

    await act(async () => {
      renderer!.update(
        <Button.Status
          disabled
          labels={labels}
          size="lg"
          status="idle"
          testID="link-status-btn"
          underline
          variant="link"
        />,
      );
    });
    expect(readAnimatedStyle(findArrowContainer().props.style)).toEqual({
      transform: [{ translateX: 0 }],
    });
  });
});
