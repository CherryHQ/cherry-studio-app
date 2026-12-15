import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DrawerBody, DrawerHeader } from '../frame';

jest.mock('../../../materials/conversation-photo', () => ({
  ConversationPhoto: 'ConversationPhoto',
}));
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
  DrawerBranchScrollView: 'DrawerBranchScrollView',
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
    expect(target.findAllByType('ConversationPhoto' as never)).toHaveLength(0);
  });

  test('the sidebar photo stays inside the native backdrop and outside the scrolling list', () => {
    const photo = { uri: 'file:///photo.webp', x: 0.5, y: 0.3, zoom: 1, intensity: 0.65 };
    act(() => {
      renderer = create(
        <DrawerBody headerHeight={100} dockHeight={44} photo={photo} onEndReached={jest.fn()}>
          {(renderViewport) => <>{renderViewport(<Text>Header</Text>, undefined)}</>}
        </DrawerBody>,
      );
    });

    const target = renderer!.root.findByType('ProgressiveBlurTarget' as never);
    const background = target.findByType('ConversationPhoto' as never);
    expect(target.children[0]).toBe(background);
    expect(background.props).toMatchObject({ photo, scene: 'sidebar' });
    const list = target.findByType('DrawerBranchScrollView' as never);
    expect(list.props.style.marginBottom).toBe(56);
    expect(list.props.style.marginTop).toBeGreaterThan(44);
    expect(list.props.contentContainerStyle.paddingTop).toBe(list.props.topInset);
  });
});
