import { haptics } from '@cherrystudio/ui/haptics';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { NavDestinationId } from '../dockTabs';
import { WideNavRail } from '../WideNavRail';

let mockShellState = {
  activeDestination: 'chat' as NavDestinationId,
  isOnboardingBlocking: false,
  navigateToDestination: jest.fn(),
  shellMode: 'wide-rail' as 'compact-dock' | 'vertical-rail' | 'wide-rail',
};

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: {
    selection: jest.fn(),
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 20 }),
}));

jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ProfileAvatarImage: (props: object) => createElement('ProfileAvatarImage', props),
  };
});

jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: (tokens: string[]) => tokens,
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

  it('applies tactile press styling and triggers selection haptics only on inactive destination switches', () => {
    act(() => {
      renderer = create(<WideNavRail />);
    });

    const chatTab = renderer!.root.findByProps({ testID: 'wide-rail-tab-chat' });
    const agentsTab = renderer!.root.findByProps({ testID: 'wide-rail-tab-agents' });
    const settingsButton = renderer!.root.findByProps({ testID: 'wide-rail-settings' });

    expect(agentsTab.props.className).toContain('active:scale-[0.97]');
    expect(settingsButton.props.className).toContain('active:scale-[0.97]');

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
});
