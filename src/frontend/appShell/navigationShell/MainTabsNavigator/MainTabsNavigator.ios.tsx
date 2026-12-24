import { IosTabDeck } from '@cherrystudio/ui/layout';
import { createStandardRouterNavigator, type NavigatorContentProps, TabRouter } from 'expo-router';
import type { ParamListBase, TabNavigationState } from 'expo-router/react-navigation';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { resolveDockTabs } from '../dockTabs';
import { mainTabsRouterOverride } from '../mainTabsRouter';
import { getNavStackRoute, NAV_ROUTE_MANIFEST } from '../navRouteManifest';
import {
  useHasLocalEdgeBack,
  useNavigationShellActions,
  useNavigationShellLayout,
  useNavigationShellVisibility,
} from '../state';
import {
  type EdgeBackRouteLike,
  type IosTabTransitionMode,
  resolveIosTabEdgeBack,
  resolveIosTabTransitionMode,
} from './iosTabEdgeBack';

type IosMainTabsCreateProps = {
  routerHistory?: TabNavigationState<ParamListBase>['history'];
};

type IosMainTabsContentProps = NavigatorContentProps<
  object,
  Record<string, never>,
  object,
  IosMainTabsCreateProps
>;

function IosMainTabsContent({
  actions,
  descriptors,
  routerHistory,
  state,
}: IosMainTabsContentProps) {
  const { pinnedTabs, shellMode } = useNavigationShellLayout();
  const { isShellNavVisible } = useNavigationShellVisibility();
  const hasLocalEdgeBack = useHasLocalEdgeBack();
  const { invokeLocalBackHandler } = useNavigationShellActions();
  const dockTabs = useMemo(() => resolveDockTabs(pinnedTabs), [pinnedTabs]);
  const dockStackRoutes = useMemo(() => new Set(dockTabs.map(getNavStackRoute)), [dockTabs]);
  const isMiniAppsHubPinned = pinnedTabs.includes('miniApps');
  const moreStackRoute = getNavStackRoute('more');
  const focusedRoute = state.routes[state.index] as EdgeBackRouteLike;

  const [navSnapshot, setNavSnapshot] = useState<{
    currentRoute: EdgeBackRouteLike;
    transitionMode: IosTabTransitionMode;
  }>(() => ({ currentRoute: focusedRoute, transitionMode: 'fade' }));

  let transitionMode = navSnapshot.transitionMode;
  if (navSnapshot.currentRoute.key !== focusedRoute.key) {
    const updatedFromRoute = state.routes.find(
      (route) => route.key === navSnapshot.currentRoute.key,
    ) as EdgeBackRouteLike | undefined;
    transitionMode = resolveIosTabTransitionMode({
      dockStackRoutes,
      fromRoute: navSnapshot.currentRoute,
      isMiniAppsHubPinned,
      moreStackRoute,
      shellMode,
      toRoute: focusedRoute,
      updatedFromState: updatedFromRoute?.state,
    });
    setNavSnapshot({ currentRoute: focusedRoute, transitionMode });
  } else if (
    navSnapshot.currentRoute.name !== focusedRoute.name ||
    navSnapshot.currentRoute.state !== focusedRoute.state
  ) {
    setNavSnapshot({ currentRoute: focusedRoute, transitionMode: navSnapshot.transitionMode });
  }

  const [visitedKeys, setVisitedKeys] = useState(() => new Set([focusedRoute.key]));
  if (!visitedKeys.has(focusedRoute.key)) {
    setVisitedKeys(new Set(visitedKeys).add(focusedRoute.key));
  }

  const edgeBack = useMemo(
    () =>
      resolveIosTabEdgeBack({
        dockStackRoutes,
        focusedRoute,
        hasLocalEdgeBack,
        history: routerHistory,
        isMiniAppsHubPinned,
        isShellNavVisible,
        routes: state.routes,
        shellMode,
        visitedKeys,
      }),
    [
      dockStackRoutes,
      focusedRoute,
      hasLocalEdgeBack,
      isMiniAppsHubPinned,
      isShellNavVisible,
      routerHistory,
      shellMode,
      state.routes,
      visitedKeys,
    ],
  );
  const isEdgeBackEnabled = edgeBack.kind !== 'disabled';
  const revealRouteKey = edgeBack.kind === 'tab-back' ? edgeBack.revealRouteKey : null;

  const latestEdgeBackRef = useRef({
    focusedKey: focusedRoute.key,
    kind: edgeBack.kind,
    routerHistory,
  });
  useLayoutEffect(() => {
    latestEdgeBackRef.current = {
      focusedKey: focusedRoute.key,
      kind: edgeBack.kind,
      routerHistory,
    };
  }, [edgeBack.kind, focusedRoute.key, routerHistory]);

  const commitEdgeBack = useCallback((): boolean => {
    const current = latestEdgeBackRef.current;
    if (
      current.focusedKey !== focusedRoute.key ||
      current.routerHistory !== routerHistory ||
      current.kind !== edgeBack.kind
    ) {
      return false;
    }
    if (edgeBack.kind === 'local-handler') {
      invokeLocalBackHandler();
      return false;
    }
    if (edgeBack.kind === 'tab-back') {
      actions.back();
      return true;
    }
    return false;
  }, [actions, edgeBack.kind, focusedRoute.key, invokeLocalBackHandler, routerHistory]);

  const { routes } = state;
  const orderedVisitedRoutes = useMemo(() => {
    const moreRoutes: typeof routes = [];
    const otherRoutes: typeof routes = [];
    for (const route of routes) {
      if (!visitedKeys.has(route.key)) continue;
      if (route.name === moreStackRoute) {
        moreRoutes.push(route);
      } else {
        otherRoutes.push(route);
      }
    }
    return [...moreRoutes, ...otherRoutes];
  }, [moreStackRoute, routes, visitedKeys]);

  return (
    <IosTabDeck
      enabled={isEdgeBackEnabled}
      focusedKey={focusedRoute.key}
      history={routerHistory}
      onCommit={commitEdgeBack}
      renderFor={(key) => descriptors[key]?.render}
      revealRouteKey={revealRouteKey}
      routes={orderedVisitedRoutes}
      transitionMode={transitionMode}
    />
  );
}

const IosMainTabs = createStandardRouterNavigator(IosMainTabsContent, TabRouter, {
  createProps: ({ state }) => ({
    routerHistory: (state as TabNavigationState<ParamListBase>).history,
  }),
});

/**
 * Borderless iOS keep-alive tab navigator using React Native Screens without a system `UITabBar`.
 * Floating navigation is rendered externally by `FloatingNavDock` (`BottomTabBar`), while
 * `IosTabEdgeBackSurface` preserves leading-edge swipe-back for secondary views and unpinned modules.
 */
export function MainTabsNavigator() {
  return (
    <IosMainTabs backBehavior="history" UNSTABLE_router={mainTabsRouterOverride}>
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.chat.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.agents.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.marketplace.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.miniApps.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.builtinTools.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </IosMainTabs>
  );
}
