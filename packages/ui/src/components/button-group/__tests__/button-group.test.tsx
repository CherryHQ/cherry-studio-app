import type { ReactNode } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ButtonGroup } from '../button-group';

const mockTriggerHaptic = jest.fn();

jest.mock('../../../haptics', () => ({
  triggerHaptic: (intent: unknown) => mockTriggerHaptic(intent),
}));

jest.mock('../../surface', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  return {
    Surface: ({ children, ...props }: { children?: ReactNode; testID?: string }) =>
      React.createElement(NativeView, { ...props, testID: props.testID ?? 'surface' }, children),
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn(() => ({ color: '#111111' })),
}));

jest.mock('../../loading/spinner', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    Spinner: (props: object) => React.createElement(NativeView, { ...props, testID: 'spinner' }),
  };
});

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
    default: {
      View: ({ children, ...props }: { children?: ReactNode }) =>
        React.createElement(NativeView, props, children),
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue,
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

describe('ButtonGroup', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(async () => false);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  it('renders items and separator inside one toolbar surface and dispatches item presses', async () => {
    const onCopy = jest.fn();
    const onShare = jest.fn();

    await act(async () => {
      renderer = create(
        <ButtonGroup accessibilityLabel="Message actions" testID="group">
          <ButtonGroup.Item icon={<View testID="copy-icon" />} onPress={onCopy} testID="copy-btn">
            Copy
          </ButtonGroup.Item>
          <ButtonGroup.Separator testID="sep" />
          <ButtonGroup.Item
            accessibilityLabel="Share"
            haptic="light"
            icon={<View testID="share-icon" />}
            onPress={onShare}
            testID="share-btn"
          />
        </ButtonGroup>,
      );
    });

    const toolbar = renderer!.root.findByProps({ accessibilityRole: 'toolbar' });
    expect(toolbar.props.accessibilityLabel).toBe('Message actions');
    expect(renderer!.root.findByProps({ testID: 'sep' })).toBeDefined();
    expect(renderer!.root.findByType(Text).props.children).toBe('Copy');

    const copyBtn = renderer!.root.find(
      (node) =>
        node.type !== ButtonGroup.Item &&
        node.props.testID === 'copy-btn' &&
        typeof node.props.onPress === 'function',
    );
    act(() => {
      copyBtn.props.onPress({});
    });
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(mockTriggerHaptic).not.toHaveBeenCalled();

    const shareBtn = renderer!.root.find(
      (node) =>
        node.type !== ButtonGroup.Item &&
        node.props.testID === 'share-btn' &&
        typeof node.props.onPress === 'function',
    );
    act(() => {
      shareBtn.props.onPress({});
    });
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(mockTriggerHaptic).toHaveBeenCalledWith('light');
  });

  it('prevents presses and exposes busy state when an item is loading or disabled', async () => {
    const onPress = jest.fn();

    await act(async () => {
      renderer = create(
        <ButtonGroup>
          <ButtonGroup.Item loading onPress={onPress} testID="loading-btn">
            Saving
          </ButtonGroup.Item>
          <ButtonGroup.Item disabled onPress={onPress} testID="disabled-btn">
            Disabled
          </ButtonGroup.Item>
        </ButtonGroup>,
      );
    });

    const loadingBtn = renderer!.root.find(
      (node) =>
        node.type !== ButtonGroup.Item &&
        node.props.testID === 'loading-btn' &&
        typeof node.props.onPress === 'function',
    );
    const disabledBtn = renderer!.root.find(
      (node) =>
        node.type !== ButtonGroup.Item &&
        node.props.testID === 'disabled-btn' &&
        typeof node.props.onPress === 'function',
    );

    expect(loadingBtn.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    expect(disabledBtn.props.accessibilityState).toMatchObject({ disabled: true });
    const spinner = renderer!.root.findByProps({ testID: 'spinner' });
    expect(spinner.props).toMatchObject({
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no',
    });
    expect(
      loadingBtn.findAll((node) => node.type === Text && node.props.children === 'Saving'),
    ).toHaveLength(1);

    act(() => {
      loadingBtn.props.onPress({});
      disabledBtn.props.onPress({});
    });
    expect(onPress).not.toHaveBeenCalled();
  });

  it('applies minimum touch target classes to the inner wrapper without percentage h-full', async () => {
    await act(async () => {
      renderer = create(
        <ButtonGroup>
          <ButtonGroup.Item testID="sized-btn">Action</ButtonGroup.Item>
        </ButtonGroup>,
      );
    });

    const pressable = renderer!.root.find(
      (node) =>
        node.type !== ButtonGroup.Item &&
        node.props.testID === 'sized-btn' &&
        typeof node.props.accessibilityRole === 'string',
    );
    const contentWrapper = pressable.find(
      (node) =>
        typeof node.props.className === 'string' &&
        node.props.className.includes('overflow-hidden'),
    );
    expect(pressable.props.className).not.toContain('min-h-11');
    expect(contentWrapper.props.className).toContain('min-h-11');
    expect(contentWrapper.props.className).toContain('min-w-11');
    expect(contentWrapper.props.className).toContain('android:min-h-12');
    expect(contentWrapper.props.className).not.toContain('h-full');
  });
});
