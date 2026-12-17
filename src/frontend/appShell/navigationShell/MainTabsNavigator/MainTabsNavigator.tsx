import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Tabs } from 'expo-router';

import { mainTabsRouterOverride } from '../mainTabsRouter';
import { NAV_ROUTE_MANIFEST } from '../navRouteManifest';

const renderNoTabBar = () => null;

/**
 * Hidden keep-alive tab navigator for top-level destinations inside `(main)`.
 * Visited module stacks remain mounted inside `RNSScreenContainer` while `FloatingNavDock`,
 * `VerticalNavRail`, and `WideNavRail` drive navigation outside the tab bar.
 */
export function MainTabsNavigator() {
  const { tabs: screenOptions } = useStackAppearance();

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
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.miniApps.stackRoute} />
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
