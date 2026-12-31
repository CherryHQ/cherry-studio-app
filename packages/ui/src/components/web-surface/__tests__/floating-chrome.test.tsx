import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import type { MenuItem } from '@ui/components/menu';
import { Text, View } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { FloatingWebBanner, FloatingWebChrome } from '../floating-chrome';

const findHostsByTestId = (root: ReactTestInstance, testID: string) =>
  root.findAll((node) => typeof node.type === 'string' && node.props.testID === testID);

const mockWithTiming = jest.fn((value: number) => value);
let latestSharedValue: { value: number } | null = null;
let mockCapturedMenuItems: readonly MenuItem[] = [];

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  const useSharedValue = (initialValue: number) => {
    const ref = React.useRef(null) as { current: { value: number } | null };
    ref.current ??= { value: initialValue };
    latestSharedValue = ref.current;
    return ref.current;
  };

  return {
    __esModule: true,
    default: {
      View: ({ children, ...props }: { children?: React.ReactNode }) =>
        React.createElement(NativeView, props, children),
    },
    Easing: {
      bezier: () => 'bezier',
      linear: 'linear',
    },
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue,
    withTiming: (value: number) => mockWithTiming(value),
  };
});

jest.mock('@ui/motion-preferences', () => ({
  useLiveReducedMotion: () => false,
}));

jest.mock('@ui/components/menu', () => {
  const React = jest.requireActual('react');
  return {
    ActionMenu: ({
      children,
      items,
    }: {
      children: React.ReactElement;
      items: readonly MenuItem[];
    }) => {
      mockCapturedMenuItems = items;
      return React.createElement(React.Fragment, null, children);
    },
  };
});

jest.mock('@ui/components/surface', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    Surface: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(NativeView, props, children),
  };
});

jest.mock('@ui/components/toolbar', () => {
  const React = jest.requireActual('react');
  const { Pressable } = jest.requireActual('react-native');
  return {
    HeaderIconButton: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(Pressable, props, children),
  };
});

jest.mock('@ui/components/typography/glyph', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    Glyph: (props: object) => React.createElement(NativeView, props),
  };
});

describe('FloatingWebChrome', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.useFakeTimers();
    mockWithTiming.mockClear();
    latestSharedValue = null;
    mockCapturedMenuItems = [];
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.useRealTimers();
  });

  it('renders leading, primary, and menu actions with custom offsets in default mode', () => {
    const onBack = jest.fn();
    const onEdit = jest.fn();
    const onReload = jest.fn();

    act(() => {
      renderer = create(
        <FloatingWebChrome
          leadingAction={{
            accessibilityLabel: 'Back',
            icon: ArrowLeftIcon,
            onPress: onBack,
            testID: 'back-btn',
          }}
          leftOffset={24}
          menuItems={[{ id: 'reload', label: 'Reload', onPress: onReload }]}
          menuLabel="More"
          menuTestID="menu-btn"
          primaryAction={{
            accessibilityLabel: 'Edit with AI',
            icon: SparklesIcon,
            onPress: onEdit,
            testID: 'edit-btn',
          }}
          rightOffset={32}
          testID="chrome-root"
          topOffset={12}
        />,
      );
    });

    const root = findHostsByTestId(renderer!.root, 'chrome-root')[0]!;
    expect(root.props.style).toEqual({ top: 12, left: 24, right: 32 });
    expect(findHostsByTestId(renderer!.root, 'back-btn')).toHaveLength(1);
    expect(findHostsByTestId(renderer!.root, 'edit-btn')).toHaveLength(1);
    expect(findHostsByTestId(renderer!.root, 'menu-btn')).toHaveLength(1);
    expect(mockCapturedMenuItems).toHaveLength(1);
    expect(mockCapturedMenuItems[0]?.id).toBe('reload');
  });

  it('folds primary action into menu, keeps exit inside single pill, and dims when idle in compact mode', () => {
    const onBack = jest.fn();
    const onEdit = jest.fn();
    const onReload = jest.fn();

    act(() => {
      renderer = create(
        <FloatingWebChrome
          compact
          fallbackAction={{
            accessibilityLabel: 'Fallback Reload',
            icon: RefreshCwIcon,
            onPress: onReload,
          }}
          leadingAction={{
            accessibilityLabel: 'Close',
            icon: ArrowLeftIcon,
            onPress: onBack,
            testID: 'close-btn',
          }}
          leftOffset={52}
          menuItems={[{ id: 'reload', label: 'Reload', onPress: onReload }]}
          menuLabel="More"
          menuTestID="menu-btn"
          primaryAction={{
            accessibilityLabel: 'Edit with AI',
            icon: SparklesIcon,
            onPress: onEdit,
            testID: 'edit-btn',
          }}
          rightOffset={48}
          testID="chrome-root"
          topOffset={10}
        />,
      );
    });

    const root = findHostsByTestId(renderer!.root, 'chrome-root')[0]!;
    expect(root.props.style).toEqual({ top: 10, left: 52, right: 48 });
    expect(root.props.className).toContain('justify-end');
    expect(findHostsByTestId(renderer!.root, 'edit-btn')).toHaveLength(0);
    expect(findHostsByTestId(renderer!.root, 'menu-btn')).toHaveLength(1);
    expect(findHostsByTestId(renderer!.root, 'close-btn')).toHaveLength(1);
    expect(mockCapturedMenuItems.map((item) => item.label)).toEqual(['Edit with AI', 'Reload']);

    const pillWrapper = renderer!.root.findAll(
      (node) => node.type === View && typeof node.props.onTouchStart === 'function',
    )[0];
    expect(pillWrapper).toBeDefined();
    expect(latestSharedValue?.value).toBe(1);

    act(() => {
      jest.advanceTimersByTime(3500);
    });
    expect(mockWithTiming).toHaveBeenLastCalledWith(0.42);
    expect(latestSharedValue?.value).toBe(0.42);

    act(() => {
      pillWrapper!.props.onTouchStart();
    });
    expect(mockWithTiming).toHaveBeenLastCalledWith(1);
    expect(latestSharedValue?.value).toBe(1);
  });
});

describe('FloatingWebBanner', () => {
  it('applies topOffset, leftOffset, and rightOffset', () => {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(
        <FloatingWebBanner leftOffset={40} rightOffset={28} topOffset={64}>
          <Text>Notice</Text>
        </FloatingWebBanner>,
      );
    });

    const container = renderer!.root.findByType(View);
    expect(container.props.style).toEqual({ top: 64, left: 40, right: 28 });
    act(() => renderer?.unmount());
  });
});
