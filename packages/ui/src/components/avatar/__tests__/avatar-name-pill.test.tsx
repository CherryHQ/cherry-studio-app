import { avatarMetrics } from '@ui/layout/avatar-metrics';
import { pressMotion } from '@ui/motion/tokens';
import type { ReactElement, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AvatarNamePill } from '../avatar-name-pill';

const PressableType = ((Pressable as unknown as { type?: unknown }).type ??
  Pressable) as typeof Pressable;

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

const mockHandlePressIn = jest.fn();
const mockHandlePressOut = jest.fn();

jest.mock('@ui/components/button/use-tactile-press', () => ({
  useTactilePress: () => ({
    animatedStyle: {},
    handlePressIn: mockHandlePressIn,
    handlePressOut: mockHandlePressOut,
  }),
}));

jest.mock('@ui/components/surface', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  return {
    Surface: ({ children, ...props }: { children?: ReactNode; testID?: string }) =>
      React.createElement(NativeView, { ...props, testID: props.testID ?? 'surface' }, children),
  };
});

jest.mock('@ui/components/tactile-pressable', () => {
  const React = jest.requireActual('react');
  const { Pressable: NativePressable } = jest.requireActual('react-native');

  return {
    TactilePressable: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement(NativePressable, props, children),
  };
});

describe('AvatarNamePill', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  test('renders trimmed name inside a non-interactive chrome pill by default', () => {
    const tree = render(<AvatarNamePill name="  Today  " testID="agent-name-pill" />);
    const root = tree.root.find(
      (node) => node.type === View && node.props.testID === 'agent-name-pill',
    );
    const surface = tree.root.findByProps({ testID: 'surface' });
    const label = tree.root.findByType(Text);

    expect(root.props.accessible).toBe(true);
    expect(root.props.accessibilityRole).toBe('text');
    expect(root.props.accessibilityLabel).toBe('Today');
    expect(StyleSheet.flatten(root.props.style)).toMatchObject({
      maxWidth: avatarMetrics.namePill.maxWidth,
    });

    expect(surface.props).toMatchObject({
      interactive: false,
      shape: 'pill',
      tone: 'chrome',
    });

    expect(label.props.children).toBe('Today');
    expect(label.props.numberOfLines).toBe(1);
    expect(label.props.ellipsizeMode).toBe('tail');
    expect(label.props.maxFontSizeMultiplier).toBe(1.2);
    expect(StyleSheet.flatten(label.props.style)).toMatchObject({ includeFontPadding: false });
  });

  test('returns null when name is empty or whitespace-only', () => {
    const emptyTree = render(<AvatarNamePill name="   " />);
    expect(emptyTree.toJSON()).toBeNull();
  });

  test('wraps in TactilePressable and enables interactive surface when onPress is provided', () => {
    const onPress = jest.fn();
    const tree = render(
      <AvatarNamePill
        accessibilityLabel="Edit Today"
        maxWidth={140}
        name="Today"
        onPress={onPress}
        testID="agent-name-pill"
      />,
    );

    const pressable = tree.root.find(
      (node) => node.type === PressableType && node.props.testID === 'agent-name-pill',
    );
    const surface = tree.root.findByProps({ testID: 'surface' });

    expect(pressable.props).toMatchObject({
      accessibilityLabel: 'Edit Today',
      accessibilityRole: 'button',
      accessible: true,
      hitSlop: 6,
      scaleTo: pressMotion.subtleScale,
    });
    expect(StyleSheet.flatten(pressable.props.style)).toMatchObject({ maxWidth: 140 });
    expect(surface.props).toMatchObject({
      interactive: true,
      shape: 'pill',
      tone: 'chrome',
    });

    act(() => {
      pressable.props.onPress();
    });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('applies minimum pill bounds on the inner content container', () => {
    const tree = render(<AvatarNamePill name="A" />);
    const surface = tree.root.findByProps({ testID: 'surface' });
    const content = surface.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('px-4'),
    );

    expect(StyleSheet.flatten(content.props.style)).toMatchObject({
      maxWidth: '100%',
      minHeight: avatarMetrics.namePill.minHeight,
      minWidth: avatarMetrics.namePill.minWidth,
    });
  });

  test('stacks avatar ahead of the pill with shared overlap and unified press feedback', () => {
    const onPress = jest.fn();
    const tree = render(
      <AvatarNamePill.Stack avatar={<View testID="avatar" />}>
        <AvatarNamePill name="Today" onPress={onPress} testID="pill" />
      </AvatarNamePill.Stack>,
    );

    const avatarWrapper = tree.root.find(
      (node) => node.type === View && node.props.className === 'z-10',
    );
    const pillWrapper = tree.root.find(
      (node) =>
        node.type === View &&
        StyleSheet.flatten(node.props.style)?.marginTop === -avatarMetrics.namePill.mirrorOverlap,
    );
    const pillPressable = pillWrapper.find(
      (node) => node.type === PressableType && node.props.testID === 'pill',
    );

    expect(avatarWrapper.findByProps({ testID: 'avatar' })).toBeDefined();
    act(() => {
      pillPressable.props.onPressIn();
      pillPressable.props.onPress();
      pillPressable.props.onPressOut();
    });
    expect(mockHandlePressIn).toHaveBeenCalledTimes(1);
    expect(mockHandlePressOut).toHaveBeenCalled();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  function render(element: ReactElement) {
    act(() => {
      renderer = create(element);
    });

    if (!renderer) {
      throw new Error('AvatarNamePill renderer was not created.');
    }

    return renderer;
  }
});
