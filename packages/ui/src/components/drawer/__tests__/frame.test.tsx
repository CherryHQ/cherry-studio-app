import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DrawerBody, DrawerHeader } from '../frame';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 44 }),
}));
jest.mock('../../progressive-blur', () => {
  const React = jest.requireActual('react');
  const ProgressiveBlur = Object.assign(
    (props: Record<string, unknown>) => React.createElement('ProgressiveBlur', props),
    {
      EdgeContainer: ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
        React.createElement('ProgressiveBlurEdgeContainer', props, children),
      Target: ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
        React.createElement('ProgressiveBlurTarget', props, children),
    },
  );
  return { ProgressiveBlur };
});
jest.mock('../../scroll-interaction', () => ({
  ScrollInteractionBoundary: ({ children }: { children: (handlers: object) => ReactNode }) =>
    children({}),
}));
jest.mock('../branch-viewport', () => ({
  DrawerBranchScrollView: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('../use-dock-metrics', () => ({
  useDockMetrics: () => ({ bottomPadding: 12, insetEnd: 16, insetStart: 16 }),
}));

describe('Drawer frame optical scroll edge', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('DrawerHeader mounts progressive top blur and native soft edge container continuously', () => {
    act(() => {
      renderer = create(
        <DrawerHeader headerHeight={100}>
          <Text>Cherry Studio</Text>
        </DrawerHeader>,
      );
    });

    const blur = renderer!.root.findByProps({ testID: 'sidebar-header-blur' });
    expect(blur.props).toMatchObject({
      edge: 'top',
      surface: 'sidebar',
      tintStrength: 'regular',
    });
    expect(
      renderer!.root.findByProps({ testID: 'sidebar-header-edge-container' }).props,
    ).toMatchObject({
      edge: 'top',
      effectStyle: 'soft',
    });
  });

  test('DrawerBody wraps scrolling content in ProgressiveBlur.Target with sidebar surface tokens', () => {
    act(() => {
      renderer = create(
        <DrawerBody headerHeight={100} onEndReached={jest.fn()}>
          {(renderViewport) => <>{renderViewport(<Text>Header</Text>, undefined)}</>}
        </DrawerBody>,
      );
    });

    const target = renderer!.root.findByType('ProgressiveBlurTarget' as never);
    expect(target.props.className).toBe('bg-background dark:bg-sidebar');
  });
});
