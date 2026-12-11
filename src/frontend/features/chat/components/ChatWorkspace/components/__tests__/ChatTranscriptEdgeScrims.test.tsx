import { Platform, StyleSheet } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatTranscriptEdgeScrims } from '../ChatTranscriptEdgeScrims';

let mockBackground = '#f9f9f9';
let mockMidBackground = 'rgba(249, 249, 249, 0.75)';
let mockClearBackground = 'rgba(249, 249, 249, 0)';
let mockIsLiquidGlassAvailable = true;
const mockUseThemeColor = jest.fn(() => mockBackground);
const mockUseResolveClassNames = jest.fn((className: string) => ({
  backgroundColor: className.endsWith('/75') ? mockMidBackground : mockClearBackground,
}));
const mockUseAnimatedStyle = jest.fn((factory: () => object) => factory());

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  return {
    ProgressiveBlur: (props: object) => React.createElement('ProgressiveBlur', props),
  };
});

jest.mock('expo-linear-gradient', () => {
  const React = jest.requireActual('react');
  return {
    LinearGradient: (props: object) => React.createElement('LinearGradient', props),
  };
});

jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => mockUseThemeColor(),
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => mockUseResolveClassNames(className),
}));

jest.mock('@/frontend/utils/constants', () => ({
  get isLiquidGlassAvailable() {
    return mockIsLiquidGlassAvailable;
  },
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: {
      View: ({ children, ...props }: { children?: React.ReactNode }) =>
        React.createElement(View, props, children),
    },
    useAnimatedStyle: (factory: () => object) => mockUseAnimatedStyle(factory),
  };
});

function sharedHeight(value: number): SharedValue<number> {
  return { get: () => value } as SharedValue<number>;
}

describe('ChatTranscriptEdgeScrims', () => {
  let renderer: ReactTestRenderer | undefined;

  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = originalOS;
    mockBackground = '#f9f9f9';
    mockMidBackground = 'rgba(249, 249, 249, 0.75)';
    mockClearBackground = 'rgba(249, 249, 249, 0)';
    mockIsLiquidGlassAvailable = true;
  });

  afterEach(() => {
    Platform.OS = originalOS;
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('skips theme and animation hooks when native Liquid Glass edge effects are active', () => {
    Platform.OS = 'ios';
    mockIsLiquidGlassAvailable = true;
    act(() => {
      renderer = create(
        <ChatTranscriptEdgeScrims
          bottomAccessoryHeight={sharedHeight(134)}
          contentTopInset={112}
          statusBarInset={54}
        />,
      );
    });

    expect(renderer!.toJSON()).toBeNull();
    expect(mockUseThemeColor).not.toHaveBeenCalled();
    expect(mockUseResolveClassNames).not.toHaveBeenCalled();
    expect(mockUseAnimatedStyle).not.toHaveBeenCalled();
  });

  test('renders non-interactive top and bottom gradient scrims on iOS below Liquid Glass', () => {
    Platform.OS = 'ios';
    mockIsLiquidGlassAvailable = false;
    act(() => {
      renderer = create(
        <ChatTranscriptEdgeScrims
          bottomAccessoryHeight={sharedHeight(134)}
          contentTopInset={112}
          statusBarInset={54}
        />,
      );
    });

    const topScrim = renderer!.root.findByProps({ testID: 'chat-transcript-top-scrim' });
    expect(topScrim.props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(topScrim.props.style)).toMatchObject({
      height: 130,
      position: 'absolute',
      top: 0,
    });

    const bottomScrim = renderer!.root.findByProps({ testID: 'chat-transcript-bottom-scrim' });
    expect(bottomScrim.props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(bottomScrim.props.style)).toMatchObject({
      bottom: 0,
      height: 126,
      opacity: 1,
    });

    const gradients = renderer!.root.findAllByType('LinearGradient' as never);
    expect(gradients).toHaveLength(2);
    expect(gradients[0].props.colors).toEqual([
      '#f9f9f9',
      '#f9f9f9',
      'rgba(249, 249, 249, 0.75)',
      'rgba(249, 249, 249, 0)',
    ]);
    const [s0, s1, s2, s3] = gradients[0].props.locations as number[];
    expect(s0).toBe(0);
    expect(s1).toBeGreaterThanOrEqual(0.7);
    expect(s2).toBeGreaterThan(s1);
    expect(s2).toBeLessThan(1);
    expect(s3).toBe(1);
    expect(gradients[1].props.colors).toEqual(['rgba(249, 249, 249, 0)', '#f9f9f9']);
  });

  test('renders scrims on Android and hides bottom scrim when height is zero', () => {
    Platform.OS = 'android';
    mockBackground = '#000000';
    mockMidBackground = 'rgba(0, 0, 0, 0.75)';
    mockClearBackground = 'rgba(0, 0, 0, 0)';
    mockIsLiquidGlassAvailable = false;

    act(() => {
      renderer = create(
        <ChatTranscriptEdgeScrims
          bottomAccessoryHeight={sharedHeight(0)}
          contentTopInset={96}
          statusBarInset={44}
        />,
      );
    });

    const bottomScrim = renderer!.root.findByProps({ testID: 'chat-transcript-bottom-scrim' });
    expect(StyleSheet.flatten(bottomScrim.props.style)).toMatchObject({
      height: 0,
      opacity: 0,
    });

    const gradients = renderer!.root.findAllByType('LinearGradient' as never);
    expect(gradients[0].props.colors).toEqual([
      '#000000',
      '#000000',
      'rgba(0, 0, 0, 0.75)',
      'rgba(0, 0, 0, 0)',
    ]);
  });
});
