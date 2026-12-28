import type { ReactNode } from 'react';
import { Platform, Text, View } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { DrawerBody, DrawerFooter, DrawerHeader } from '../frame';

jest.mock('../../../materials/conversation-photo', () => ({
  ConversationPhoto: 'ConversationPhoto',
}));
jest.mock('../../../materials/edge-guard', () => {
  const React = jest.requireActual('react');
  return {
    EdgeGuard: {
      Sidebar: (props: Record<string, unknown>) => React.createElement('EdgeGuardSidebar', props),
    },
  };
});
jest.mock('react-native-gesture-handler', () => {
  const React = jest.requireActual('react');
  return {
    GestureDetector: ({ children, gesture }: { children?: ReactNode; gesture: unknown }) =>
      React.createElement('GestureDetectorMock', { gesture }, children),
    useTapGesture: (config: unknown) => config,
  };
});
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: {
      View: ({ children, ...props }: { children?: ReactNode }) =>
        React.createElement(NativeView, props, children),
    },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    useAnimatedStyle: (factory: () => object) => factory(),
  };
});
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
    jest.restoreAllMocks();
  });

  test('DrawerHeader renders opaque top edge guard by default without photo', () => {
    act(() => {
      renderer = create(
        <DrawerHeader headerHeight={100}>
          <Text>Cherry Studio</Text>
        </DrawerHeader>,
      );
    });

    const guard = renderer!.root.findByType('EdgeGuardSidebar' as never);
    expect(guard.props).toMatchObject({
      edge: 'top',
      fadeHeight: 30,
      height: 122,
    });
    expect(renderer!.root.findAllByProps({ testID: 'sidebar-header-blur' })).toHaveLength(0);
    expect(
      renderer!.root.findByProps({ testID: 'sidebar-header-edge-container' }).props,
    ).toMatchObject({
      edge: 'top',
      effectStyle: 'soft',
    });
  });

  test('DrawerHeader mounts progressive top blur and native soft edge container over a photo', () => {
    act(() => {
      renderer = create(
        <DrawerHeader headerHeight={100} overPhoto>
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
    expect(renderer!.root.findAllByType('EdgeGuardSidebar' as never)).toHaveLength(0);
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
    expect(target.findAllByType('EdgeGuardSidebar' as never)).toHaveLength(0);
    const list = target.findByType('DrawerBranchScrollView' as never);
    expect(list.props.style).toBeUndefined();
    expect(list.props.contentContainerStyle.paddingBottom).toBe(12);
  });

  test('the plain list scrolls beneath the transparent dock and pads its final row clear of the controls', () => {
    const body = (dockHeight: number) => (
      <DrawerBody headerHeight={100} dockHeight={dockHeight} onEndReached={jest.fn()}>
        {(renderViewport) => <>{renderViewport(<Text>Header</Text>, undefined)}</>}
      </DrawerBody>
    );
    act(() => {
      renderer = create(body(44));
    });
    const list = renderer!.root.findByType('DrawerBranchScrollView' as never);
    expect(renderer!.root.findAllByType('EdgeGuardSidebar' as never)).toHaveLength(0);
    expect(list.props.style).toBeUndefined();
    expect(list.props.contentContainerStyle).toMatchObject({ paddingBottom: 64, paddingTop: 100 });

    act(() => renderer!.update(body(48)));
    expect(list.props.style).toBeUndefined();
    expect(list.props.contentContainerStyle.paddingBottom).toBe(68);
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
    expect(list.props.contentContainerStyle.paddingBottom).toBe(8);
    expect(target.findAllByType('EdgeGuardSidebar' as never)).toHaveLength(0);
  });

  test('DrawerFooter mounts a subtle bottom progressive blur and isolates dock touches on Android', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const onDockHeightChange = jest.fn();

    act(() => {
      renderer = create(
        <DrawerFooter
          dockHeight={44}
          isSelecting={false}
          isWideRail={false}
          leading={<Text testID="dock-avatar">Avatar</Text>}
          onDockHeightChange={onDockHeightChange}
          progress={{ get: () => 0 } as never}
          selection={<Text>Cancel</Text>}
        >
          <Text testID="dock-settings">Settings</Text>
        </DrawerFooter>,
      );
    });

    const outer = renderer!.root.findAll((node) => node.type === View)[0]!;
    expect(outer.props.pointerEvents).toBe('box-none');
    expect(renderer!.root.findAllByType('EdgeGuardSidebar' as never)).toHaveLength(0);
    const blur = renderer!.root.findByType('ProgressiveBlur' as never);
    expect(blur.props).toMatchObject({
      edge: 'bottom',
      surface: 'sidebar',
      tintStrength: 'subtle',
    });
    expect(
      renderer!.root.findByProps({ testID: 'sidebar-footer-edge-container' }).props,
    ).toMatchObject({
      edge: 'bottom',
      effectStyle: 'soft',
    });

    const detector = renderer!.root.findByType('GestureDetectorMock' as never);
    expect(detector.props.gesture).toEqual({ disableReanimated: true, enabled: false });

    const dockContainer = detector.children[0] as ReactTestInstance;
    expect(dockContainer.props.style).toEqual({
      paddingBottom: 12,
      paddingEnd: 16,
      paddingStart: 16,
    });
    expect(
      detector.findAll((node) => node.type === Text && node.props.testID === 'dock-avatar'),
    ).toHaveLength(1);
    expect(
      detector.findAll((node) => node.type === Text && node.props.testID === 'dock-settings'),
    ).toHaveLength(1);

    const measuredRow = detector.find(
      (node) => node.type === View && typeof node.props.onLayout === 'function',
    );
    act(() => {
      measuredRow.props.onLayout({ nativeEvent: { layout: { height: 48 } } });
    });
    expect(onDockHeightChange).toHaveBeenCalledWith(48);
  });

  test('DrawerFooter unmounts selection controls while inactive and mounts them when selecting', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const renderFooter = (isSelecting: boolean) => (
      <DrawerFooter
        dockHeight={44}
        isSelecting={isSelecting}
        isWideRail={false}
        onDockHeightChange={jest.fn()}
        progress={{ get: () => (isSelecting ? 1 : 0) } as never}
        selection={<Text testID="dock-cancel">Cancel</Text>}
      >
        <Text testID="dock-settings">Settings</Text>
      </DrawerFooter>
    );

    act(() => {
      renderer = create(renderFooter(false));
    });
    expect(
      renderer!.root.findAll((node) => node.type === Text && node.props.testID === 'dock-cancel'),
    ).toHaveLength(0);

    act(() => {
      renderer!.update(renderFooter(true));
    });
    expect(
      renderer!.root.findAll((node) => node.type === Text && node.props.testID === 'dock-cancel'),
    ).toHaveLength(1);
  });
});
