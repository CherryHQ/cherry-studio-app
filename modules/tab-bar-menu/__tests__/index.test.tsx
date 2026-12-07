import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

describe('TabBarMenuAnchorView', () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  test('resolves to null when the native view is unavailable', () => {
    jest.doMock('expo', () => ({
      requireNativeView: () => {
        throw new Error('TabBarMenu unavailable');
      },
    }));

    const {
      TabBarMenuAnchorView,
      TabBarScrollBindingView,
      TabBarStateObserverView,
    } = require('../index');
    expect(TabBarMenuAnchorView).toBeNull();
    expect(TabBarScrollBindingView).toBeNull();
    expect(TabBarStateObserverView).toBeNull();
  });

  test('unwraps nativeEvent payloads and stays non-interactive when available', () => {
    jest.doMock('expo', () => ({
      requireNativeView: (_moduleName: string, viewName?: string) => {
        if (viewName === 'TabBarScrollBindingView') return 'NativeScrollBinding';
        if (viewName === 'TabBarStateObserverView') return 'NativeTabBarStateObserver';
        return 'NativeTabBarMenu';
      },
    }));

    const {
      TabBarMenuAnchorView,
      TabBarScrollBindingView,
      TabBarStateObserverView,
    } = require('../index');
    const onAction = jest.fn();
    const onStateChange = jest.fn();
    let renderer: ReactTestRenderer | undefined;

    act(() => {
      renderer = create(
        <>
          <TabBarMenuAnchorView
            enabled
            items={[
              {
                actions: [{ destructive: true, id: 'unpin', title: 'Unpin' }],
                screenKey: 'plugins',
              },
            ]}
            onAction={onAction}
          />
          <TabBarScrollBindingView bindingKey="chat" edgeEffect="soft" enabled />
          <TabBarStateObserverView enabled onStateChange={onStateChange} outerBottomInset={34} />
        </>,
      );
    });

    const nativeView = renderer!.root.findByType('NativeTabBarMenu' as never);
    expect(nativeView.props.pointerEvents).toBe('none');
    expect(nativeView.props.enabled).toBe(true);

    const scrollBinding = renderer!.root.findByType('NativeScrollBinding' as never);
    expect(scrollBinding.props.pointerEvents).toBe('none');
    expect(scrollBinding.props.bindingKey).toBe('chat');
    expect(scrollBinding.props.edgeEffect).toBe('soft');
    expect(scrollBinding.props.enabled).toBe(true);

    const stateObserver = renderer!.root.findByType('NativeTabBarStateObserver' as never);
    expect(stateObserver.props.pointerEvents).toBe('none');
    expect(stateObserver.props.enabled).toBe(true);
    expect(stateObserver.props.outerBottomInset).toBe(34);
    expect(stateObserver.props.style).toBe(StyleSheet.absoluteFill);

    act(() => {
      nativeView.props.onAction({
        nativeEvent: { actionId: 'unpin', screenKey: 'plugins' },
      });
      stateObserver.props.onStateChange({
        nativeEvent: {
          minimized: true,
          orbLeadingExtent: 83,
          orbCenterFromBottom: 52,
          orbHeight: 62,
        },
      });
    });

    expect(onAction).toHaveBeenCalledWith({ actionId: 'unpin', screenKey: 'plugins' });
    expect(onStateChange).toHaveBeenCalledWith({
      minimized: true,
      orbLeadingExtent: 83,
      orbCenterFromBottom: 52,
      orbHeight: 62,
    });
    act(() => renderer?.unmount());
  });
});
