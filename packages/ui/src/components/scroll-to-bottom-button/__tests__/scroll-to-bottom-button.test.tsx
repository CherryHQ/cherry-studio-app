import { ReduceMotion, type SharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { duration, easing, pressMotion } from '../../../motion';
import { ScrollToBottomButton } from '../components/scroll-to-bottom-button';

let mockReducedMotion = false;

jest.mock('../../background-press/background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: React.ReactNode }) => children,
}));

jest.mock('../../button/use-button-reduced-motion', () => ({
  useButtonReducedMotion: () => mockReducedMotion,
}));

jest.mock('../../surface/surface-frame/surface-frame', () => {
  const React = jest.requireActual('react');

  return {
    SurfaceFrame: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement('SurfaceFrame', props, children),
  };
});

jest.mock('@cherrystudio/app-icons/icons/arrow-down', () => {
  const React = jest.requireActual('react');
  return function MockArrowDownIcon(props: object) {
    return React.createElement('ArrowDownIcon', props);
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({
    backgroundColor: 'rgba(120, 120, 120, 0.24)',
    borderColor: 'rgba(160, 160, 160, 0.3)',
    borderWidth: 1,
  }),
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');

  function MockAnimatedView({ children, ...props }: { children?: React.ReactNode }) {
    return React.createElement('AnimatedView', props, children);
  }

  return {
    __esModule: true,
    default: { View: MockAnimatedView },
    Easing: { bezier: () => 'bezier' },
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useSharedValue: (initial: number) => {
      const value = React.useRef(initial);
      return { get: () => value.current, set: (next: number) => (value.current = next) };
    },
    withSpring: jest.fn((value: number) => value),
    withTiming: jest.fn((value: number) => value),
  };
});

function sharedValue<T>(value: T): SharedValue<T> {
  return { get: () => value } as SharedValue<T>;
}

describe('ScrollToBottomButton', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
  });

  it('positions above the accessory and preserves the visible button interaction', () => {
    const onPress = jest.fn();

    act(() => {
      renderer = create(
        <ScrollToBottomButton
          accessibilityLabel="Scroll to bottom"
          bottomAccessoryHeight={sharedValue(72)}
          gap={8}
          isAtBottom={false}
          onPress={onPress}
        />,
      );
    });

    expect(renderer!.root.findByType('SurfaceFrame').props).toMatchObject({
      className: 'border border-border bg-card',
      cornerRadius: 18,
      interactive: true,
      style: [
        { alignItems: 'center', height: 36, justifyContent: 'center', width: 36 },
        { borderColor: 'rgba(160, 160, 160, 0.3)', borderWidth: 1 },
      ],
    });
    expect(renderer!.root.findByType('SurfaceFrame').props.tintColor).toBeUndefined();

    const animatedViews = renderer!.root.findAllByType('AnimatedView');
    expect(animatedViews[0].props.style).toEqual([
      { alignItems: 'center', bottom: 0, left: 0, position: 'absolute', right: 0 },
      { transform: [{ translateY: -80 }] },
    ]);
    expect(animatedViews[1].props).toMatchObject({
      pointerEvents: 'auto',
      style: { opacity: 1, transform: [{ scale: 1 }] },
    });

    const button = renderer!.root.findByType('View');
    expect(button.props).toMatchObject({
      accessibilityLabel: 'Scroll to bottom',
      accessibilityRole: 'button',
      hitSlop: 8,
    });

    act(() => button.props.onClick({}));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('hides and disables the button at the bottom', () => {
    act(() => {
      renderer = create(
        <ScrollToBottomButton
          accessibilityLabel="Scroll to bottom"
          bottomAccessoryHeight={sharedValue(72)}
          gap={8}
          isAtBottom
          onPress={jest.fn()}
        />,
      );
    });

    expect(renderer!.root.findAllByType('AnimatedView')[1].props).toMatchObject({
      accessibilityElementsHidden: true,
      pointerEvents: 'none',
      style: { opacity: 0, transform: [{ scale: 0.9 }] },
    });
    const visibility = {
      duration: duration.fast,
      easing: easing.settle,
      reduceMotion: ReduceMotion.System,
    };
    expect(withTiming).toHaveBeenCalledWith(0, visibility);
    expect(withTiming).toHaveBeenCalledWith(0.9, visibility);
  });

  it.each([false, true])('responds to press and release with Reduce Motion %s', (reducedMotion) => {
    mockReducedMotion = reducedMotion;
    const onPress = jest.fn();
    act(() => {
      renderer = create(
        <ScrollToBottomButton
          accessibilityLabel="Scroll to bottom"
          gap={8}
          isAtBottom={false}
          onPress={onPress}
        />,
      );
    });
    const button = renderer!.root.find(
      (node) =>
        node.props.accessibilityRole === 'button' && typeof node.props.onPressIn === 'function',
    );
    expect(button.props.className?.split(' ')).toContain('active:opacity-80');

    jest.clearAllMocks();
    act(() => {
      button.props.onPressIn();
      button.props.onPressOut();
    });
    expect(onPress).not.toHaveBeenCalled();
    if (reducedMotion) {
      expect(withTiming).not.toHaveBeenCalled();
      expect(withSpring).not.toHaveBeenCalled();
    } else {
      expect(withTiming).toHaveBeenCalledWith(pressMotion.scale, expect.any(Object));
      expect(withSpring).toHaveBeenCalledWith(1, expect.any(Object));
    }
  });

  it('supports trailing alignment with horizontal clearance above the accessory', () => {
    act(() => {
      renderer = create(
        <ScrollToBottomButton
          accessibilityLabel="Scroll to bottom"
          alignment="end"
          bottomAccessoryHeight={sharedValue(72)}
          gap={14}
          isAtBottom={false}
          onPress={jest.fn()}
        />,
      );
    });

    expect(renderer!.root.findAllByType('AnimatedView')[0].props.style).toEqual([
      {
        alignItems: 'flex-end',
        bottom: 0,
        left: 0,
        paddingHorizontal: 16,
        position: 'absolute',
        right: 0,
      },
      { transform: [{ translateY: -86 }] },
    ]);
  });

  it('uses the list edge when there is no floating accessory', () => {
    act(() => {
      renderer = create(
        <ScrollToBottomButton
          accessibilityLabel="Scroll to bottom"
          gap={5}
          isAtBottom={false}
          onPress={jest.fn()}
        />,
      );
    });

    expect(renderer!.root.findAllByType('AnimatedView')[0].props.style).toEqual([
      { alignItems: 'center', bottom: 0, left: 0, position: 'absolute', right: 0 },
      { transform: [{ translateY: -5 }] },
    ]);
  });
});
