import { View } from 'react-native';
import { withRepeat, withTiming } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Skeleton } from '../skeleton';

let mockReducedMotion = false;

jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: (active: boolean) => active && !mockReducedMotion,
}));

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => 'bezier', inOut: (value: unknown) => value },
    ReduceMotion: { Never: 'never' },
    cancelAnimation: jest.fn(),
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
    withRepeat: jest.fn((value: unknown) => value),
    withTiming: jest.fn((target: number) => target),
  };
});

describe('Skeleton', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
  });

  test('pulses quietly with continuous corners while loading', () => {
    act(() => {
      renderer = create(<Skeleton className="h-4 w-32" testID="skeleton" />);
    });

    const skeleton = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'skeleton',
    );
    expect(skeleton.props.accessibilityElementsHidden).toBe(true);
    expect(skeleton.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(skeleton.props.className).toContain('rounded-lg border-continuous bg-secondary');
    expect(withTiming).toHaveBeenCalledTimes(1);
    expect(withRepeat).toHaveBeenCalledTimes(1);
  });

  test('stays static under Reduce Motion or animation="none" and unwraps children when loaded', () => {
    mockReducedMotion = true;
    act(() => {
      renderer = create(<Skeleton testID="reduced-skeleton" />);
    });
    expect(withTiming).not.toHaveBeenCalled();

    mockReducedMotion = false;
    act(() => {
      renderer!.update(
        <Skeleton animation="none" isLoading testID="static-skeleton">
          <View testID="loaded-child" />
        </Skeleton>,
      );
    });
    expect(withTiming).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        <Skeleton isLoading={false} testID="done-skeleton">
          <View testID="loaded-child" />
        </Skeleton>,
      );
    });
    expect(
      renderer!.root.findAll(
        (node) => node.type !== Skeleton && node.props.testID === 'done-skeleton',
      ),
    ).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'loaded-child' })).toBeDefined();
  });
});
