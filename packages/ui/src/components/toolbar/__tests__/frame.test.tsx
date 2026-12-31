import { avatarMetrics } from '@ui/layout/avatar-metrics';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { OverlayToolbar, ToolbarHangingLabel, ToolbarTitleHitArea } from '../frame';

const PressableType = ((Pressable as unknown as { type?: unknown }).type ??
  Pressable) as typeof Pressable;

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 32 }),
}));
jest.mock('@ui/components/progressive-blur', () => ({ ProgressiveBlur: 'ProgressiveBlur' }));
jest.mock('@ui/components/surface', () => {
  const React = jest.requireActual('react');
  const SurfaceMock = ({
    children,
    ...props
  }: Record<string, unknown> & { children?: ReactNode }) =>
    React.createElement('Surface', props, children);
  const SurfaceGroupMock = ({
    children,
    ...props
  }: Record<string, unknown> & { children?: ReactNode }) =>
    React.createElement('SurfaceGroup', props, children);
  return {
    Surface: Object.assign(SurfaceMock, { Group: SurfaceGroupMock }),
  };
});

describe('OverlayToolbar', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders a scoped progressive top backdrop and optical Surface pills for identity and accessory', () => {
    act(() => {
      renderer = create(
        <OverlayToolbar
          accessory={<Text>Switch</Text>}
          identity={<Text>Assistant</Text>}
          leading={null}
          trailing={null}
        />,
      );
    });

    const blur = renderer!.root.findByType('ProgressiveBlur' as never);
    expect(blur.props).toMatchObject({
      edge: 'top',
      surface: 'chat-background',
      testID: 'chat-header-frosted-backdrop',
      tintStrength: 'regular',
    });
    expect(blur.props.solidFraction).toBeGreaterThanOrEqual(0.32);
    expect(blur.props.solidFraction).toBeLessThanOrEqual(0.56);

    const surfaces = renderer!.root.findAllByType('Surface' as never);
    expect(surfaces).toHaveLength(2);
    expect(surfaces[0].props).toMatchObject({ className: 'bg-card/70', shape: 'pill' });
    expect(surfaces[1].props).toMatchObject({
      className: 'bg-card/70',
      interactive: true,
      shape: 'circle',
    });
  });

  test('renders centered floating slot without wrapping it in an extra Surface pill', () => {
    act(() => {
      renderer = create(
        <OverlayToolbar
          accessory={<Text>Switch</Text>}
          center={<Text testID="mirror-center">Mirror</Text>}
          leading={null}
          trailing={null}
        />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'mirror-center' }).props.children).toBe('Mirror');
    const surfaces = renderer!.root.findAllByType('Surface' as never);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].props).toMatchObject({
      className: 'bg-card/70',
      interactive: true,
      shape: 'circle',
    });
  });

  test('anchors ToolbarHangingLabel flush with the top safe area', () => {
    act(() => {
      renderer = create(
        <ToolbarHangingLabel>
          <Text testID="hanging-pill">Today</Text>
        </ToolbarHangingLabel>,
      );
    });

    const container = renderer!.root.findByType(View);
    expect(StyleSheet.flatten(container.props.style)).toMatchObject({ paddingTop: 32 });
    expect(renderer!.root.findByProps({ testID: 'hanging-pill' }).props.children).toBe('Today');
  });

  test('renders a transparent mirror-width ToolbarTitleHitArea only when pressable', () => {
    const onPress = jest.fn();
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    act(() => {
      renderer = create(
        <ToolbarTitleHitArea onPress={onPress} onPressIn={onPressIn} onPressOut={onPressOut} />,
      );
    });

    const hitArea = renderer!.root.findByType(PressableType);
    expect(hitArea.props.accessible).toBe(false);
    expect(StyleSheet.flatten(hitArea.props.style)).toMatchObject({
      height: 44,
      width: avatarMetrics.mirror.width,
    });
    act(() => {
      hitArea.props.onPressIn();
      hitArea.props.onPress();
      hitArea.props.onPressOut();
    });
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.update(<ToolbarTitleHitArea />);
    });
    expect(renderer!.toJSON()).toBeNull();
  });
});
