import { Tabs } from 'expo-router';
import { useMemo } from 'react';

import { mainTabsRouterOverride, NAV_ROUTE_MANIFEST } from '@/frontend/appShell/navigationShell';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

export const unstable_settings = { initialRouteName: '(chat)' };

const renderNoTabBar = () => null;

/**
 * Hidden keep-alive tab navigator for top-level destinations inside `(main)`.
 * Visited module stacks remain mounted inside `RNSScreenContainer` while `FloatingNavDock`,
 * `VerticalNavRail`, and `WideNavRail` drive navigation outside the tab bar.
 */
export default function MainTabsLayout() {
  const backgroundColor = useThemeColor('background');

  const screenOptions = useMemo(
    () => ({
      animation: 'none' as const,
      headerShown: false,
      lazy: true,
      sceneStyle: { backgroundColor },
    }),
    [backgroundColor],
  );

  return (
    <Tabs
      backBehavior="history"
      detachInactiveScreens
      screenOptions={screenOptions}
      tabBar={renderNoTabBar}
      UNSTABLE_router={mainTabsRouterOverride}
    >
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.chat.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.agents.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.marketplace.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </Tabs>
  );
}
