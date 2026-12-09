import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { AccessibilityInfo, AppState, type AppStateStatus, StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useResolveClassNames } from 'uniwind';

import { ShimmerText } from '../shimmer-text';

const mockCancelAnimation = jest.fn();
const mockWithRepeat = jest.fn(
  (
    animation: unknown,
    _numberOfReps?: number,
    _reverse?: boolean,
    _callback?: unknown,
    _reduceMotion?: unknown,
  ) => animation,
);
const mockWithTiming = jest.fn((value: unknown, _config?: unknown) => value);

jest.mock('@react-native-masked-view/masked-view', () => {
  const { View } = jest.requireActual('react-native');

  function MockMaskedView(props: object) {
    return <View {...props} />;
  }

  return { __esModule: true, default: MockMaskedView };
});

jest.mock('expo-linear-gradient', () => {
  const { View } = jest.requireActual('react-native');

  function MockLinearGradient(props: object) {
    return <View {...props} />;
  }

  return { LinearGradient: MockLinearGradient };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: jest.fn((className: string) => ({ color: `resolved:${className}` })),
}));

jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  const useSharedValue = (initialValue: number) => {
    const ref = React.useRef(null) as {
      current: {
        get: () => number;
        set: (nextValue: number) => void;
        value: number;
      } | null;
    };
    ref.current ??= {
      get() {
        return this.value;
      },
      set(nextValue: number) {
        this.value = nextValue;
      },
      value: initialValue,
    };
    return ref.current;
  };

  return {
    __esModule: true,
    cancelAnimation: (value: unknown) => mockCancelAnimation(value),
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue,
    withRepeat: (...args: Parameters<typeof mockWithRepeat>) => mockWithRepeat(...args),
    withTiming: (value: unknown, config?: unknown) => mockWithTiming(value, config),
  };
});

describe('ShimmerText', () => {
  let renderer: ReactTestRenderer | undefined;
  const initialAppState = AppState.currentState;
  const removeAppState = jest.fn();
  const removeMotion = jest.fn();
  let onAppState: (state: AppStateStatus) => void;
  let onReduceMotion: (enabled: boolean) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    AppState.currentState = 'active';
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      onAppState = listener;
      return { remove: removeAppState };
    });
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_event, listener) => {
      onReduceMotion = listener as typeof onReduceMotion;
      return { remove: removeMotion };
    });
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    AppState.currentState = initialAppState;
    jest.restoreAllMocks();
  });

  it('sweeps a soft token-colored gradient through the text glyphs', async () => {
    await act(async () => {
      renderer = create(
        <ShimmerText className="font-mono text-xs" numberOfLines={1} testID="status">
          Generating image
        </ShimmerText>,
      );
    });

    const baseText = () =>
      renderer!.root.findAllByType(Text).find((node) => node.props.testID === 'status')!;
    expect(baseText().props.className).toBe('font-mono text-xs text-foreground');

    act(() => {
      baseText().props.onLayout({ nativeEvent: { layout: { width: 100 } } });
    });

    const mask = renderer!.root.findByType(MaskedView);
    const gradient = renderer!.root.findByType(LinearGradient);
    const maskText = mask.props.maskElement;

    expect(baseText().props.className).toBe('font-mono text-xs text-muted-foreground');
    expect(mask.props).toMatchObject({
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
      pointerEvents: 'none',
    });
    expect(StyleSheet.flatten(mask.props.style)).toMatchObject({
      bottom: 0,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    });
    expect(maskText.type).toBe(Text);
    expect(maskText.props).toMatchObject({
      children: 'Generating image',
      className: 'font-mono text-xs text-foreground',
      numberOfLines: 1,
    });
    expect(gradient.props).toMatchObject({
      colors: [
        'resolved:text-foreground/0',
        'resolved:text-foreground',
        'resolved:text-foreground/0',
      ],
      locations: [0, 0.5, 1],
    });
    expect(mockWithTiming).toHaveBeenCalledWith(100, {
      duration: 2000,
      easing: 'linear',
    });
    expect(mockWithRepeat).toHaveBeenCalledWith(100, -1, false, undefined, 'never');

    act(() => renderer!.update(<ShimmerText active={false}>Generating image</ShimmerText>));
    expect(renderer!.root.findAllByType(LinearGradient)).toHaveLength(0);
    expect(mockCancelAnimation).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['inactive', false, false],
    ['Reduce Motion', true, true],
  ])('shows static foreground text when %s', async (_case, active, reducedMotion) => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(reducedMotion);

    await act(async () => {
      renderer = create(<ShimmerText active={active}>Generating image</ShimmerText>);
    });
    const baseText = renderer!.root.findByType(Text);
    act(() => {
      baseText.props.onLayout({ nativeEvent: { layout: { width: 100 } } });
    });

    expect(renderer!.root.findAllByType(MaskedView)).toHaveLength(0);
    expect(renderer!.root.findAllByType(LinearGradient)).toHaveLength(0);
    expect(baseText.props.className).toBe('text-foreground');
    expect(useResolveClassNames).not.toHaveBeenCalled();
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(mockCancelAnimation).not.toHaveBeenCalled();
  });

  it('shares subscriptions and pauses for background or a live Reduce Motion change', async () => {
    await act(async () => {
      renderer = create(
        <>
          <ShimmerText>First</ShimmerText>
          <ShimmerText>Second</ShimmerText>
        </>,
      );
    });
    act(() => {
      for (const text of renderer!.root.findAllByType(Text)) {
        text.props.onLayout({ nativeEvent: { layout: { width: 100 } } });
      }
    });
    const highlights = () => renderer!.root.findAllByType(MaskedView);
    expect(highlights()).toHaveLength(2);
    expect(AppState.addEventListener).toHaveBeenCalledTimes(1);
    expect(AccessibilityInfo.addEventListener).toHaveBeenCalledTimes(1);
    expect(AccessibilityInfo.isReduceMotionEnabled).toHaveBeenCalledTimes(1);

    act(() => {
      AppState.currentState = 'background';
      onAppState('background');
    });
    expect(highlights()).toHaveLength(0);
    expect(mockCancelAnimation).toHaveBeenCalledTimes(2);
    act(() => onReduceMotion(true));
    act(() => {
      AppState.currentState = 'active';
      onAppState('active');
    });
    expect(highlights()).toHaveLength(0);
    act(() => onReduceMotion(false));
    expect(highlights()).toHaveLength(2);

    act(() => renderer!.unmount());
    renderer = undefined;
    expect(removeAppState).toHaveBeenCalledTimes(1);
    expect(removeMotion).toHaveBeenCalledTimes(1);
  });
});
