import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { OverlayToolbar } from '../frame';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 32 }),
}));
jest.mock('../../progressive-blur', () => ({ ProgressiveBlur: 'ProgressiveBlur' }));
jest.mock('../../surface', () => {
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
});
