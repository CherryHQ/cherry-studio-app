import type { ImageSourcePropType } from 'react-native';

import type { NavTabId } from '../navRouteManifest';

export const navTabBarIcons: Record<
  NavTabId,
  { icon: ImageSourcePropType; selectedIcon: ImageSourcePropType }
> = {
  chat: {
    icon: require('@/assets/nav-tab-bar/chat.png'),
    selectedIcon: require('@/assets/nav-tab-bar/chat-filled.png'),
  },
  agents: {
    icon: require('@/assets/nav-tab-bar/agents.png'),
    selectedIcon: require('@/assets/nav-tab-bar/agents-filled.png'),
  },
  drawings: {
    icon: require('@/assets/nav-tab-bar/drawings.png'),
    selectedIcon: require('@/assets/nav-tab-bar/drawings-filled.png'),
  },
  plugins: {
    icon: require('@/assets/nav-tab-bar/plugins.png'),
    selectedIcon: require('@/assets/nav-tab-bar/plugins-filled.png'),
  },
  marketplace: {
    icon: require('@/assets/nav-tab-bar/marketplace.png'),
    selectedIcon: require('@/assets/nav-tab-bar/marketplace-filled.png'),
  },
  files: {
    icon: require('@/assets/nav-tab-bar/files.png'),
    selectedIcon: require('@/assets/nav-tab-bar/files-filled.png'),
  },
  devices: {
    icon: require('@/assets/nav-tab-bar/devices.png'),
    selectedIcon: require('@/assets/nav-tab-bar/devices-filled.png'),
  },
  more: {
    icon: require('@/assets/nav-tab-bar/more.png'),
    selectedIcon: require('@/assets/nav-tab-bar/more-filled.png'),
  },
};
