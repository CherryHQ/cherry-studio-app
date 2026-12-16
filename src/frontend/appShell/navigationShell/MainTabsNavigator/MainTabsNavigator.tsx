import { Tabs } from 'expo-router';
import { useMemo } from 'react';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { mainTabsRouterOverride } from '../mainTabsRouter';
import { NAV_ROUTE_MANIFEST } from '../navRouteManifest';

const renderNoTabBar = () => null;

/**
 * Hidden keep-alive tab navigator for top-level destinations inside `(main)`.
 * Visited module stacks remain mounted inside `RNSScreenContainer` while `FloatingNavDock`,
 * `VerticalNavRail`, and `WideNavRail` drive navigation outside the tab bar.
 */
export function MainTabsNavigator() {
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
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.skills.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.mcp.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.builtinTools.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.ssh.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.agentMarket.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </Tabs>
  );
}
