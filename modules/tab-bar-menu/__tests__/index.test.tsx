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

    const { TabBarMenuAnchorView } = require('../index');
    expect(TabBarMenuAnchorView).toBeNull();
  });

  test('unwraps nativeEvent payloads and stays non-interactive when available', () => {
    jest.doMock('expo', () => ({
      requireNativeView: () => 'NativeTabBarMenu',
    }));

    const { TabBarMenuAnchorView } = require('../index');
    const onAction = jest.fn();
    let renderer: ReactTestRenderer | undefined;

    act(() => {
      renderer = create(
        <TabBarMenuAnchorView
          enabled
          items={[
            {
              actions: [{ destructive: true, id: 'unpin', title: 'Unpin' }],
              screenKey: 'plugins',
            },
          ]}
          onAction={onAction}
        />,
      );
    });

    const nativeView = renderer!.root.findByType('NativeTabBarMenu' as never);
    expect(nativeView.props.pointerEvents).toBe('none');
    expect(nativeView.props.enabled).toBe(true);

    act(() => {
      nativeView.props.onAction({
        nativeEvent: { actionId: 'unpin', screenKey: 'plugins' },
      });
    });

    expect(onAction).toHaveBeenCalledWith({ actionId: 'unpin', screenKey: 'plugins' });
    act(() => renderer?.unmount());
  });
});
