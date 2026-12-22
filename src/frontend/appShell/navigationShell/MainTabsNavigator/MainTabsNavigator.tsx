import { KeepAliveTabDeck } from '@cherrystudio/ui/layout';
import { createStandardRouterNavigator, type NavigatorContentProps, TabRouter } from 'expo-router';
import { useMemo, useState } from 'react';

import { mainTabsRouterOverride } from '../mainTabsRouter';
import { NAV_ROUTE_MANIFEST } from '../navRouteManifest';

type KeepAliveMainTabsContentProps = NavigatorContentProps<object, Record<string, never>, object>;

function KeepAliveMainTabsContent({ descriptors, state }: KeepAliveMainTabsContentProps) {
  const focusedRoute = state.routes[state.index];
  const [visitedKeys, setVisitedKeys] = useState(() => new Set([focusedRoute.key]));
  if (!visitedKeys.has(focusedRoute.key)) {
    setVisitedKeys(new Set(visitedKeys).add(focusedRoute.key));
  }

  const { routes } = state;
  const visitedRoutes = useMemo(
    () => routes.filter((route) => visitedKeys.has(route.key)),
    [routes, visitedKeys],
  );

  return (
    <KeepAliveTabDeck
      focusedKey={focusedRoute.key}
      renderFor={(key) => descriptors[key]?.render}
      routes={visitedRoutes}
    />
  );
}

const KeepAliveMainTabs = createStandardRouterNavigator(KeepAliveMainTabsContent, TabRouter);

/**
 * Hidden keep-alive tab navigator for Android and Web top-level destinations inside `(main)`.
 * Keeps visited tabs mounted behind `opacity: 0` with memoized scenes and no JS tab-bar animation,
 * avoiding `BottomTabView` triple-renders, Fragment detach spikes, and hidden-tab HWUI overdraw.
 */
export function MainTabsNavigator() {
  return (
    <KeepAliveMainTabs backBehavior="history" UNSTABLE_router={mainTabsRouterOverride}>
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.chat.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.agents.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.marketplace.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.miniApps.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.builtinTools.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <KeepAliveMainTabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </KeepAliveMainTabs>
  );
}
