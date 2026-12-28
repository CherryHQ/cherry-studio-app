import { TactilePressable } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { NavDestinationId } from '../dockTabs';
import { WideNavRail } from '../WideNavRail';

let mockShellState = {
  activeDestination: 'chat' as NavDestinationId,
  isOnboardingBlocking: false,
  navigateToDestination: jest.fn(),
  shellMode: 'wide-rail' as 'compact-dock' | 'vertical-rail' | 'wide-rail',
};

const mockOpenSubscription = jest.fn();
const mockNavigate = jest.fn();
let mockAccount = { isEnterprise: false, isSignedIn: false };
let mockSubscribed = false;
let mockCanUpgrade = true;

jest.mock('@/frontend/appShell/account', () => ({ useAccount: () => ({ state: mockAccount }) }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    getState: () => ({ scope: 'current' }),
    subscribe: () => () => {},
  }),
  useQuery: () => ({ data: 0 }),
}));
jest.mock('expo-router', () => ({
  usePathname: () => '/',
  useRouter: () => ({ navigate: mockNavigate }),
}));
jest.mock('@/frontend/appShell/privacy', () => ({ usePrivacyConsentPending: () => false }));
jest.mock('@cherrystudio/app-icons/icons/bell', () => () => null);
jest.mock('@/frontend/hooks/useCloud', () => ({ useCloud: () => ({ state: {} }) }));
jest.mock('@cherrystudio/app-icons/icons/sparkles', () => () => null);
jest.mock('@test/cherry-ui/tactile-pressable', () => ({
  TactilePressable: 'TactilePressable',
}));

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    selection: jest.fn(),
  },
}));

jest.mock('@cherrystudio/app-icons/icons/settings', () => {
  const { createElement } = jest.requireActual('react');
  return (props: object) => createElement('SettingsIcon', props);
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 20 }),
}));

jest.mock('@/frontend/appShell/cloud', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AccountAvatarMenu: (props: object) => createElement('AccountAvatarMenu', props),
    canShowCloudUpgradeEntries: () => mockCanUpgrade,
    openSubscriptionSheet: (request: unknown) => mockOpenSubscription(request),
    selectCloudSubscriptionSummary: () => ({
      isSubscribed: mockSubscribed,
      activePlan: { display_name: 'Plus' },
    }),
  };
});

jest.mock('uniwind', () => ({
  useCSSVariable: (tokens: string[]) => tokens.map((name) => name.replace('--color-', '')),
}));

jest.mock('../NavIcon', () => {
  const { createElement } = jest.requireActual('react');
  return {
    NavIcon: (props: object) => createElement('NavIcon', props),
  };
});

jest.mock('../state', () => ({
  useNavigationShell: () => mockShellState,
}));

describe('WideNavRail', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAccount = { isEnterprise: false, isSignedIn: false };
    mockSubscribed = false;
    mockCanUpgrade = true;
    mockShellState = {
      activeDestination: 'chat',
      isOnboardingBlocking: false,
      navigateToDestination: jest.fn(),
      shellMode: 'wide-rail',
    };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('splits settings and avatar menu at the bottom while wrapping rail tabs in a ScrollView', () => {
    act(() => {
      renderer = create(<WideNavRail />);
    });

    const scrollView = renderer!.root.findByType(ScrollView);
    const chatTab = scrollView.findByProps({ testID: 'wide-rail-tab-chat' });
    const agentsTab = scrollView.findByProps({ testID: 'wide-rail-tab-agents' });
    const settingsButton = renderer!.root
      .findByProps({ testID: 'wide-rail-settings' })
      .findByType(TactilePressable);
    const avatarMenu = renderer!.root.findByProps({ testID: 'wide-rail-account-menu' });

    expect(agentsTab.type).toBe(TactilePressable);
    expect(settingsButton.type).toBe(TactilePressable);
    expect(avatarMenu.props).toMatchObject({
      preferredAlign: 'start',
      source: 'sidebar',
    });
    expect(avatarMenu.props.returnTo).toBeUndefined();

    act(() => {
      chatTab.props.onPress();
    });
    expect(haptics.selection).not.toHaveBeenCalled();

    act(() => {
      agentsTab.props.onPress();
      settingsButton.props.onPress();
    });
    expect(haptics.selection).toHaveBeenCalledTimes(2);
    expect(mockShellState.navigateToDestination).toHaveBeenNthCalledWith(1, 'chat');
    expect(mockShellState.navigateToDestination).toHaveBeenNthCalledWith(2, 'agents');
    expect(mockShellState.navigateToDestination).toHaveBeenNthCalledWith(3, 'settings');
  });

  it('opens the notification center above the current destination without switching tabs', () => {
    act(() => {
      renderer = create(<WideNavRail />);
    });
    const button = renderer!.root
      .findByProps({ testID: 'wide-rail-notifications' })
      .findByType(TactilePressable);
    act(() => button.props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('/notifications');
    expect(mockShellState.navigateToDestination).not.toHaveBeenCalled();
  });

  it('shows the subscription action above Settings and sends signed-out users to the upgrade flow', () => {
    act(() => {
      renderer = create(<WideNavRail />);
    });
    const actions = renderer!.root.findAll(
      ({ props, type }) =>
        type === TactilePressable &&
        (props.testID === 'wide-rail-subscription' || props.testID === 'wide-rail-settings'),
    );
    expect([...new Set(actions.map(({ props }) => props.testID))]).toEqual([
      'wide-rail-subscription',
      'wide-rail-settings',
    ]);
    const [subscription] = actions;
    expect(subscription.type).toBe(TactilePressable);
    expect(subscription.props.className).not.toContain('active:scale-');
    expect(subscription.props.accessibilityLabel).toBe('cloud.subscription');
    act(() => subscription.props.onPress());
    expect(mockOpenSubscription).toHaveBeenCalledWith({ source: 'sidebar' });
  });

  it('hides the subscription action when subscribed, Enterprise, or new purchases are unavailable', () => {
    mockSubscribed = true;
    mockCanUpgrade = true;
    mockAccount = { isEnterprise: false, isSignedIn: true };
    act(() => {
      renderer = create(<WideNavRail />);
    });
    expect(renderer!.root.findAllByProps({ testID: 'wide-rail-subscription' })).toHaveLength(0);

    mockSubscribed = false;
    mockAccount.isEnterprise = true;
    act(() => renderer!.update(<WideNavRail />));
    expect(renderer!.root.findAllByProps({ testID: 'wide-rail-subscription' })).toHaveLength(0);

    mockAccount.isEnterprise = false;
    mockCanUpgrade = false;
    act(() => renderer!.update(<WideNavRail />));
    expect(renderer!.root.findAllByProps({ testID: 'wide-rail-subscription' })).toHaveLength(0);
  });
});
