import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Composer } from '../components/composer';
import { surfaceRadius } from '../utils/composer-layout';

jest.mock('../../background-press/background-press-adapter/background-press-adapter', () => ({
  BackgroundPressAdapter: ({ children, ...props }: { children?: React.ReactNode }) =>
    jest.requireActual('react').createElement('NativeBackgroundPress', props, children),
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('../../button/use-button-reduced-motion', () => ({
  useButtonReducedMotion: () => false,
}));
jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));
jest.mock('uniwind', () => ({
  useCSSVariable: (names: string[]) => names.map(() => '#000000'),
  useResolveClassNames: () => ({ color: '#111827', fontSize: 16 }),
  useUniwind: () => ({ theme: 'light' }),
  withUniwind: (component: unknown) => component,
}));
jest.mock('heroui-native/portal', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  return {
    Portal: ({ children }: { children?: ReactNode }) =>
      React.createElement(MockView, null, children),
  };
});
jest.mock('expo-glass-effect', () => {
  const React = jest.requireActual('react');

  return {
    GlassContainer: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement('GlassContainer', props, children),
    GlassView: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement('GlassView', props, children),
    isGlassEffectAPIAvailable: () => true,
    isLiquidGlassAvailable: () => true,
  };
});
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');

  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => 'bezier', ease: 'ease', inOut: (easing: unknown) => easing },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never', System: 'system' },
    interpolate: (value: number, _input: number[], output: number[]) =>
      output[0]! + (output[1]! - output[0]!) * value,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedReaction: jest.fn(),
    useAnimatedStyle: (factory: () => object) => factory(),
    useDerivedValue: (read: () => unknown) => ({ get: read }),
    useReducedMotion: () => false,
    useSharedValue: (initial: number) =>
      React.useRef({ get: () => initial, set: jest.fn() }).current,
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

describe('Composer Liquid Glass (iOS 26+)', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('renders one outer GlassView for the unified Composer and avoids nested GlassViews', () => {
    act(() => {
      renderer = create(
        <Composer onChangeText={jest.fn()} onSend={jest.fn()} value="">
          <Composer.Toolbar>
            <Composer.Action accessibilityLabel="Inside" testID="inside-action">
              <View />
            </Composer.Action>
            <Composer.Pill accessibilityLabel="Model" testID="inside-pill">
              <Text>GPT</Text>
            </Composer.Pill>
            <Composer.Send testID="inside-send" />
          </Composer.Toolbar>
        </Composer>,
      );
    });

    expect(renderer!.root.findAllByType('GlassContainer' as never)).toHaveLength(0);

    const glassViews = renderer!.root.findAllByType('GlassView' as never);
    // Single native Liquid Glass capsule on Composer; no glass-inside-glass on toolbar controls.
    expect(glassViews).toHaveLength(1);
    expect(glassViews[0].props.isInteractive).toBeUndefined();

    const shadow = renderer!.root.find(
      (node) => node.type === View && node.props.className === 'ios:shadow-field android:shadow-sm',
    );
    expect(shadow.findByType('GlassView' as never)).toBe(glassViews[0]);
    expect(StyleSheet.flatten(shadow.props.style)).toMatchObject({
      borderCurve: 'continuous',
      borderRadius: surfaceRadius,
    });
    expect(StyleSheet.flatten(shadow.props.style).overflow).toBeUndefined();

    expect(
      renderer!.root.findByProps({ testID: 'inside-action' }).findAllByType('GlassView' as never),
    ).toHaveLength(0);
    expect(
      renderer!.root.findByProps({ testID: 'inside-pill' }).findAllByType('GlassView' as never),
    ).toHaveLength(0);
    expect(
      renderer!.root.findByProps({ testID: 'inside-send' }).findAllByType('GlassView' as never),
    ).toHaveLength(0);
  });
});
