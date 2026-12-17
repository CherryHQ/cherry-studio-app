import { Text, TextInput, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BrowserChrome } from '../browser-chrome';

const mockHapticsSelection = jest.fn();
const mockHapticsLight = jest.fn();

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../../../motion-preferences', () => ({
  useAmbientMotion: () => false,
}));
jest.mock('../../../haptics', () => ({
  haptics: {
    selection: () => mockHapticsSelection(),
    light: () => mockHapticsLight(),
  },
}));
jest.mock('../../../layout/keyboard-spacer', () => ({
  KeyboardSpacer: () => null,
}));
jest.mock('../../input', () => {
  const { TextInput: MockTextInput } = jest.requireActual('react-native');
  return {
    Input: (props: Record<string, unknown>) => <MockTextInput {...props} />,
  };
});
jest.mock('../../tactile-pressable', () => {
  const { Pressable } = jest.requireActual('react-native');
  return {
    TactilePressable: ({
      children,
      contentClassName: _contentClassName,
      contentStyle: _contentStyle,
      ...props
    }: Record<string, unknown>) => <Pressable {...props}>{children}</Pressable>,
  };
});
jest.mock(
  '@cherrystudio/app-icons/icons/chevron-left',
  () => jest.requireActual('react-native').View,
);
jest.mock(
  '@cherrystudio/app-icons/icons/chevron-right',
  () => jest.requireActual('react-native').View,
);
jest.mock('@cherrystudio/app-icons/icons/ellipsis', () => jest.requireActual('react-native').View);
jest.mock('@cherrystudio/app-icons/icons/globe', () => jest.requireActual('react-native').View);
jest.mock('@cherrystudio/app-icons/icons/lock', () => jest.requireActual('react-native').View);
jest.mock(
  '@cherrystudio/app-icons/icons/refresh-cw',
  () => jest.requireActual('react-native').View,
);
jest.mock('@cherrystudio/app-icons/icons/shield', () => jest.requireActual('react-native').View);
jest.mock('@cherrystudio/app-icons/icons/sparkles', () => jest.requireActual('react-native').View);
jest.mock('@cherrystudio/app-icons/icons/x', () => jest.requireActual('react-native').View);

const OMNI_LABELS = {
  addressPlaceholder: 'Search or enter URL',
  pageSettings: 'Page Settings',
  reload: 'Reload',
  stop: 'Stop',
  clear: 'Clear',
  cancel: 'Cancel',
};

const TOOLBAR_LABELS = {
  back: 'Back',
  forward: 'Forward',
  channels: 'Channels',
  tabs: 'Tabs (3)',
  more: 'More',
};

describe('BrowserChrome', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  it('keeps loading hairline and takeover bar silent at rest, and handles Omni-bar inline editing and 5-slot toolbar', () => {
    const onSubmitUrl = jest.fn();
    const onOpenPageSettings = jest.fn();
    const onOpenTabs = jest.fn();
    const onTakeoverPress = jest.fn();

    act(() => {
      renderer = create(
        <BrowserChrome.Shell
          loading={false}
          loadingLabel="Loading"
          omniBar={{
            navigationKey: 'tab-1:1',
            hostname: 'creator.xiaohongshu.com',
            rawUrl: 'https://creator.xiaohongshu.com/publish/publish',
            isSecure: true,
            isStartPage: false,
            isLoading: false,
            isDesktopUa: true,
            labels: OMNI_LABELS,
            onOpenPageSettings,
            onSubmitUrl,
            onReload: jest.fn(),
          }}
          toolbar={{
            canGoBack: true,
            canGoForward: false,
            tabCount: 3,
            hasSignedInChannel: true,
            labels: TOOLBAR_LABELS,
            onBack: jest.fn(),
            onForward: jest.fn(),
            onOpenChannels: jest.fn(),
            onOpenTabs,
            onOpenMore: jest.fn(),
          }}
        >
          <View testID="web-canvas" />
        </BrowserChrome.Shell>,
      );
    });

    const root = renderer!.root;
    expect(root.findAllByProps({ testID: 'browser-loading-hairline' })).toHaveLength(0);
    expect(root.findAllByProps({ testID: 'browser-takeover-assist-bar' })).toHaveLength(0);
    expect(root.findAllByProps({ testID: 'browser-channels-signed-in-dot' })).toHaveLength(1);
    const badgeTexts = root
      .findByProps({ testID: 'browser-tab-count-badge' })
      .findAllByType(Text)
      .map((node) => node.props.children);
    expect(badgeTexts).toEqual(['3']);

    // Tap AA button -> Page Settings
    act(() => {
      root.findByProps({ testID: 'browser-aa-button' }).props.onPress();
    });
    expect(onOpenPageSettings).toHaveBeenCalledTimes(1);

    // Tap Omni-bar -> inline editing -> submit URL
    act(() => {
      root.findByProps({ testID: 'browser-omnibar-display' }).props.onPress();
    });
    const input = root.findByType(TextInput);
    expect(input.props.value).toBe('https://creator.xiaohongshu.com/publish/publish');
    expect(input.props.className).toContain('text-foreground');
    act(() => {
      input.props.onChangeText('zhihu.com/hot');
    });
    act(() => {
      root.findByType(TextInput).props.onSubmitEditing();
    });
    expect(onSubmitUrl).toHaveBeenCalledWith('zhihu.com/hot');

    // Re-enter edit mode, then switch tab (navigationKey changes) -> inline draft resets cleanly
    act(() => {
      root.findByProps({ testID: 'browser-omnibar-display' }).props.onPress();
    });
    expect(root.findAllByProps({ testID: 'browser-omnibar-editing' })).toHaveLength(1);

    // Update to loading + active takeover + new navigationKey -> hairline/assist appear & edit draft closes
    act(() => {
      renderer!.update(
        <BrowserChrome.Shell
          loading
          loadingLabel="Loading"
          takeoverBanner={{
            title: 'Xiaohongshu Draft',
            actionLabel: 'Open',
            onPress: onTakeoverPress,
          }}
          omniBar={{
            navigationKey: 'tab-2:1',
            hostname: 'zhihu.com',
            rawUrl: 'https://www.zhihu.com/hot',
            isSecure: true,
            isStartPage: false,
            isLoading: true,
            isDesktopUa: false,
            labels: OMNI_LABELS,
            onOpenPageSettings,
            onSubmitUrl,
            onReload: jest.fn(),
          }}
          toolbar={{
            canGoBack: true,
            canGoForward: false,
            tabCount: 3,
            hasSignedInChannel: false,
            labels: TOOLBAR_LABELS,
            onBack: jest.fn(),
            onForward: jest.fn(),
            onOpenChannels: jest.fn(),
            onOpenTabs,
            onOpenMore: jest.fn(),
          }}
        >
          <View testID="web-canvas" />
        </BrowserChrome.Shell>,
      );
    });

    expect(root.findAllByProps({ testID: 'browser-omnibar-editing' })).toHaveLength(0);
    expect(root.findAllByProps({ testID: 'browser-omnibar' })).toHaveLength(1);
    expect(root.findAllByProps({ testID: 'browser-loading-hairline' })).toHaveLength(1);
    expect(root.findAllByProps({ testID: 'browser-channels-signed-in-dot' })).toHaveLength(0);
    act(() => {
      root.findByProps({ testID: 'browser-takeover-assist-bar' }).props.onPress();
    });
    expect(onTakeoverPress).toHaveBeenCalledTimes(1);
  });

  it('renders 4-column Quick-Dial Start Page with quiet signed-in dots only on signed-in portals', () => {
    const onSelectItem = jest.fn();
    const onCloseBrowser = jest.fn();

    act(() => {
      renderer = create(
        <BrowserChrome.StartPage
          bookmarksTitle="Saved Bookmarks"
          closeLabel="Close Browser"
          onCloseBrowser={onCloseBrowser}
          onSelectItem={onSelectItem}
          quickDialItems={[
            {
              id: 'creator-xhs',
              title: 'Xiaohongshu Creator',
              monogram: '红',
              url: 'https://creator.xiaohongshu.com/publish/publish',
              signedIn: true,
            },
            {
              id: 'social-zhihu',
              title: 'Zhihu Hot',
              monogram: '知',
              url: 'https://www.zhihu.com/hot',
              signedIn: false,
            },
          ]}
          quickDialTitle="Quick Dial"
          savedBookmarks={[]}
          title="Start Page"
        />,
      );
    });

    const root = renderer!.root;
    expect(root.findAllByProps({ testID: 'browser-quickdial-signed-in-creator-xhs' })).toHaveLength(
      1,
    );
    expect(
      root.findAllByProps({ testID: 'browser-quickdial-signed-in-social-zhihu' }),
    ).toHaveLength(0);

    act(() => {
      root.findByProps({ testID: 'browser-quickdial-creator-xhs' }).props.onPress();
    });
    expect(onSelectItem).toHaveBeenCalledWith(expect.objectContaining({ id: 'creator-xhs' }));

    act(() => {
      root.findByProps({ testID: 'browser-start-close-button' }).props.onPress();
    });
    expect(onCloseBrowser).toHaveBeenCalledTimes(1);
  });

  it('renders 2-column visual TabGrid cards and dispatches tab selection and close actions', () => {
    const onSelectTab = jest.fn();
    const onCloseTab = jest.fn();

    act(() => {
      renderer = create(
        <BrowserChrome.TabGrid
          labels={{
            startPage: 'Start Page',
            desktop: 'Desktop',
            signedIn: 'Signed in',
            closeTab: 'Close tab',
          }}
          onCloseTab={onCloseTab}
          onSelectTab={onSelectTab}
          tabs={[
            {
              id: 'tab-1',
              title: '',
              hostname: '',
              monogram: '·',
              isStartPage: true,
              isActive: false,
              isDesktopUa: false,
              isSignedIn: false,
            },
            {
              id: 'tab-2',
              title: 'Xiaohongshu Creator',
              hostname: 'creator.xiaohongshu.com',
              monogram: 'X',
              isStartPage: false,
              isActive: true,
              isDesktopUa: true,
              isSignedIn: true,
            },
          ]}
        />,
      );
    });

    const root = renderer!.root;
    act(() => {
      root.findByProps({ testID: 'browser-tab-row-tab-2' }).props.onPress();
    });
    expect(onSelectTab).toHaveBeenCalledWith('tab-2');

    act(() => {
      root.findByProps({ testID: 'browser-tab-close-tab-2' }).props.onPress();
    });
    expect(onCloseTab).toHaveBeenCalledWith('tab-2');
  });
});
