import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('../../../haptics', () => ({
  haptics: {
    selection: jest.fn(),
  },
}));

const { BottomTabBar } =
  jest.requireActual<typeof import('../bottom-tab-bar')>('../bottom-tab-bar.tsx');
const { BottomTabBarLensFrame } = jest.requireActual<
  typeof import('../bottom-tab-bar-lens-frame/bottom-tab-bar-lens-frame')
>('../bottom-tab-bar-lens-frame/bottom-tab-bar-lens-frame.tsx');

describe('BottomTabBar non-iOS fallback', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('renders cleanly on non-iOS platforms without mounting a Skia GPU loupe', () => {
    const onValueChange = jest.fn();
    act(() => {
      renderer = create(
        <>
          <BottomTabBar
            items={[
              {
                accessibilityLabel: 'Chat',
                renderIcon: ({ isActive }) => (
                  <View testID={`chat-icon-${isActive ? 'active' : 'idle'}`} />
                ),
                testID: 'tab-chat',
                value: 'chat',
              },
              {
                accessibilityLabel: 'More',
                renderIcon: ({ isActive }) => (
                  <View testID={`more-icon-${isActive ? 'active' : 'idle'}`} />
                ),
                testID: 'tab-more',
                value: 'more',
              },
            ]}
            onValueChange={onValueChange}
            testID="dock"
            value="chat"
          />
          <BottomTabBarLensFrame
            iconSnapshot={null}
            lensProgress={{ get: () => 0, set: jest.fn(), value: 0 } as never}
            pillHeight={44}
            pillWidth={76}
            pillX={{ get: () => 0, set: jest.fn(), value: 0 } as never}
            rowHeight={48}
            rowWidth={354}
            showIndicator
            testID="fallback-lens"
            velocityStretch={{ get: () => 0, set: jest.fn(), value: 0 } as never}
            velocityX={{ get: () => 0, set: jest.fn(), value: 0 } as never}
          />
        </>,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'chat-icon-active' })).toBeTruthy();
    expect(renderer!.root.findByProps({ testID: 'more-icon-idle' })).toBeTruthy();
    expect(renderer!.root.findByProps({ testID: 'fallback-lens' }).children).toHaveLength(0);
  });
});
