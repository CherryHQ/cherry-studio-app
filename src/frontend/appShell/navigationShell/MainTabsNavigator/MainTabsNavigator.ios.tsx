import { IosTabDeck } from '@cherrystudio/ui/layout';
import { createStandardRouterNavigator, type NavigatorContentProps, TabRouter } from 'expo-router';
import type { ParamListBase, TabNavigationState } from 'expo-router/react-navigation';
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { resolveDockTabs } from '../dockTabs';
import { mainTabsRouterOverride } from '../mainTabsRouter';
import { getNavStackRoute, NAV_ROUTE_MANIFEST } from '../navRouteManifest';
import {
  useHasLocalEdgeBack,
  useNavigationShellActions,
  useNavigationShellLayout,
  useNavigationShellVisibility,
} from '../state';
import { resolveIosTabEdgeBack } from './iosTabEdgeBack';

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
  const focusedRoute = state.routes[state.index];

  const [visitedKeys, setVisitedKeys] = useState(() => new Set([focusedRoute.key]));
  if (!visitedKeys.has(focusedRoute.key)) {
    setVisitedKeys(new Set(visitedKeys).add(focusedRoute.key));
  }

  const { routes } = state;
  useEffect(() => {
    const nextPrewarmRoute = routes.find(
      (route) => dockStackRoutes.has(route.name) && !visitedKeys.has(route.key),
    );
    if (!nextPrewarmRoute) return;

    let cancelled = false;
    let idleHandle: number | undefined;
    const timer = setTimeout(() => {
      if (cancelled) return;
      const runPrewarm = () => {
        if (cancelled) return;
        startTransition(() => {
          setVisitedKeys((prev) =>
            prev.has(nextPrewarmRoute.key) ? prev : new Set(prev).add(nextPrewarmRoute.key),
          );
        });
      };
      if (typeof requestIdleCallback === 'function') {
        idleHandle = requestIdleCallback(runPrewarm, { timeout: 600 });
      } else {
        runPrewarm();
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (idleHandle !== undefined && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleHandle);
      }
    };
  }, [dockStackRoutes, routes, visitedKeys]);

  const edgeBack = useMemo(
    () =>
      resolveIosTabEdgeBack({
        dockStackRoutes,
        focusedRoute,
        hasLocalEdgeBack,
        history: routerHistory,
        isShellNavVisible,
        routes: state.routes,
        shellMode,
        visitedKeys,
      }),
    [
      dockStackRoutes,
      focusedRoute,
      hasLocalEdgeBack,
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

  const commitEdgeBack = useCallback(() => {
    const current = latestEdgeBackRef.current;
    if (
      current.focusedKey !== focusedRoute.key ||
      current.routerHistory !== routerHistory ||
      current.kind !== edgeBack.kind
    ) {
      return;
    }
    if (edgeBack.kind === 'local-handler') {
      invokeLocalBackHandler();
    } else if (edgeBack.kind === 'tab-back') {
      actions.back();
    }
  }, [actions, edgeBack.kind, focusedRoute.key, invokeLocalBackHandler, routerHistory]);

  const moreStackRoute = getNavStackRoute('more');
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
    />
  );
}

const IosMainTabs = createStandardRouterNavigator(IosMainTabsContent, TabRouter, {
  createProps: ({ state }) => ({
    routerHistory: (state as TabNavigationState<ParamListBase>).history,
  }),
});

/**
 * Borderless iOS keep-alive tab navigator backed by `IosTabDeck` without a system `UITabBar`.
 * Keeps visited tabs attached in UIKit and pre-warms remaining pinned dock tabs while idle so
 * switching avoids `UIViewController` teardown/rebuild and cold-mount spikes.
 * Floating navigation is rendered externally by `FloatingNavDock` (`BottomTabBar`), while
 * `IosTabEdgeBackSurface` preserves leading-edge swipe-back for secondary views and unpinned modules.
 */
export function MainTabsNavigator() {
  return (
    <IosMainTabs backBehavior="history" UNSTABLE_router={mainTabsRouterOverride}>
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.chat.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.agents.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.skills.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.mcp.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.builtinTools.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.ssh.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.agentMarket.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </IosMainTabs>
  );
}
