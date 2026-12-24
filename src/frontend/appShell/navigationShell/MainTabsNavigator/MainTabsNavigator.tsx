import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Tabs } from 'expo-router';
import { Platform } from 'react-native';

import { mainTabsRouterOverride } from '../mainTabsRouter';
import { NAV_ROUTE_MANIFEST } from '../navRouteManifest';

const renderNoTabBar = () => null;

/**
 * Hidden keep-alive tab navigator for top-level destinations inside `(main)`.
 * Detaching inactive tab Fragments on Android removes off-screen tabs from `ViewRootImpl`
 * (avoiding RN 0.88 `display: 'none'` -> `View.INVISIBLE` window-insets and focus-scan cost)
 * while Expo Router and `lazy: true` preserve visited tab React state.
 */
export function MainTabsNavigator() {
  const { tabs: screenOptions } = useStackAppearance();

  return (
    <Tabs
      backBehavior="history"
      detachInactiveScreens={Platform.OS === 'android'}
      screenOptions={screenOptions}
      tabBar={renderNoTabBar}
      UNSTABLE_router={mainTabsRouterOverride}
    >
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.chat.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.agents.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.marketplace.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.miniApps.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.builtinTools.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <Tabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </Tabs>
  );
}
