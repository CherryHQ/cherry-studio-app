import {
  CommonActions,
  type NavigationAction,
  type NavigationState,
  type ParamListBase,
  StackActions,
  TabActions,
  type TabNavigationState,
} from 'expo-router/react-navigation';
import { useEffect } from 'react';

import { getNavStackRoute, type NavDestinationId } from './navRouteManifest';
import { type MainNavigatorHandler, useOptionalNavigationShellActions } from './state';

export type MainStackNavigationLike = {
  dispatch: (action: NavigationAction) => void;
  getParent?: () => MainStackNavigationLike | undefined;
  getState: () => Readonly<NavigationState> | undefined;
};

export type MainDispatchStep =
  | { target: string; type: 'popToTop' }
  | { state: Parameters<typeof CommonActions.reset>[0]; target: string; type: 'stackReset' }
  | { count: number; target: string; type: 'tabGoBack' }
  | { route: string; target: string; type: 'tabJumpTo' }
  | { route: string; target: string; type: 'tabReplace' };

export type MainNavigationPlan =
  | { type: 'fallback' }
  | { type: 'noop' }
  | { actions: MainDispatchStep[]; type: 'dispatch' };

function resolveMainStackState(
  navigation: MainStackNavigationLike,
): Readonly<NavigationState> | undefined {
  const rootState = navigation.getState();
  if (!rootState?.routes?.length) return undefined;
  // Inside `(drawer)/(content)/(main)/_layout`, `useNavigation()` resolves to the parent Drawer navigator.
  // Target `(main)`'s nested Stack state so root switches dispatch against the content stack.
  const mainRoute = rootState.routes.find((route) => route.name === '(main)');
  if (mainRoute) {
    return mainRoute.state as Readonly<NavigationState> | undefined;
  }
  return rootState;
}

/**
 * Pure transition planner for top-level switches across `(drawer)/(content)/(main)` Stack
 * and its nested keep-alive `(tabs)` navigator.
 */
export function planMainNavigation(
  mainStackState: Readonly<NavigationState> | undefined,
  id: NavDestinationId,
): MainNavigationPlan {
  if (!mainStackState?.routes?.length) {
    return { type: 'fallback' };
  }

  const tabsRoute = mainStackState.routes.find((route) => route.name === '(tabs)');
  const tabsState = tabsRoute?.state as Readonly<TabNavigationState<ParamListBase>> | undefined;
  if (!tabsState?.routes?.length) {
    return { type: 'fallback' };
  }

  const targetRoute = getNavStackRoute(id);
  const needsPopMainStack = mainStackState.index > 0;
  const activeTabRoute = tabsState.routes[tabsState.index];
  const currentTabName = activeTabRoute?.name;
  const routeHistory = (tabsState.history ?? []).filter(
    (item): item is { key: string; type: 'route' } => item.type === 'route',
  );
  const actions: MainDispatchStep[] = [];

  if (currentTabName === targetRoute) {
    const nestedState = activeTabRoute?.state;
    if (id !== 'chat' && nestedState?.key) {
      const rootRoute = nestedState.routes?.[0];
      if (rootRoute?.name === 'index') {
        if ((nestedState.index ?? 0) > 0) {
          actions.push({ target: nestedState.key, type: 'popToTop' });
        }
      } else if (
        rootRoute &&
        nestedState.stale === false &&
        Array.isArray(nestedState.routeNames) &&
        nestedState.routeNames.includes('index')
      ) {
        const { crossTabReturnEntries: _ignored, ...cleanState } =
          nestedState as NavigationState & {
            crossTabReturnEntries?: unknown;
          };
        const existingIndexRoute = nestedState.routes.find((route) => route.name === 'index');
        actions.push({
          state: { ...cleanState, index: 0, routes: [existingIndexRoute ?? { name: 'index' }] },
          target: nestedState.key,
          type: 'stackReset',
        });
      }
    }
    if (needsPopMainStack) {
      actions.push({ target: mainStackState.key, type: 'popToTop' });
    }
    return actions.length > 0 ? { actions, type: 'dispatch' } : { type: 'noop' };
  }

  if (id === 'chat') {
    const chatRoute = tabsState.routes.find((route) => route.name === '(chat)');
    const chatHistoryIndex = chatRoute
      ? routeHistory.findIndex((item) => item.key === chatRoute.key)
      : -1;
    if (routeHistory.length > 1) {
      actions.push({ count: routeHistory.length - 1, target: tabsState.key, type: 'tabGoBack' });
    }
    if (chatHistoryIndex !== 0 || routeHistory.length <= 1) {
      actions.push({ route: '(chat)', target: tabsState.key, type: 'tabReplace' });
    }
    if (needsPopMainStack) {
      actions.push({ target: mainStackState.key, type: 'popToTop' });
    }
    return { actions, type: 'dispatch' };
  }

  if (currentTabName === '(chat)') {
    actions.push({ route: targetRoute, target: tabsState.key, type: 'tabJumpTo' });
    if (needsPopMainStack) {
      actions.push({ target: mainStackState.key, type: 'popToTop' });
    }
    return { actions, type: 'dispatch' };
  }

  const existingTargetRoute = tabsState.routes.find((route) => route.name === targetRoute);
  const targetHistoryIndex = existingTargetRoute
    ? routeHistory.findIndex((item) => item.key === existingTargetRoute.key)
    : -1;
  if (targetHistoryIndex >= 0 && targetHistoryIndex < routeHistory.length - 1) {
    actions.push({
      count: routeHistory.length - 1 - targetHistoryIndex,
      target: tabsState.key,
      type: 'tabGoBack',
    });
  } else {
    if (routeHistory.length > 2) {
      actions.push({ count: routeHistory.length - 2, target: tabsState.key, type: 'tabGoBack' });
    }
    actions.push({ route: targetRoute, target: tabsState.key, type: 'tabReplace' });
  }

  if (needsPopMainStack) {
    actions.push({ target: mainStackState.key, type: 'popToTop' });
  }
  return { actions, type: 'dispatch' };
}

function applyMainNavigationPlan(
  navigation: MainStackNavigationLike,
  actions: readonly MainDispatchStep[],
) {
  for (const step of actions) {
    switch (step.type) {
      case 'popToTop':
        navigation.dispatch({ ...StackActions.popToTop(), target: step.target });
        break;
      case 'stackReset':
        navigation.dispatch({ ...CommonActions.reset(step.state), target: step.target });
        break;
      case 'tabGoBack':
        for (let i = 0; i < step.count; i += 1) {
          navigation.dispatch({ ...CommonActions.goBack(), target: step.target });
        }
        break;
      case 'tabJumpTo':
        navigation.dispatch({ ...TabActions.jumpTo(step.route), target: step.target });
        break;
      case 'tabReplace':
        navigation.dispatch({ ...TabActions.replace(step.route), target: step.target });
        break;
    }
  }
}

/** Connects `(main)` Stack's navigation instance so root dock/rail switches keep history clean. */
export function useRegisterMainNavigator(navigation: MainStackNavigationLike): void {
  const register = useOptionalNavigationShellActions()?.registerMainNavigator;

  useEffect(() => {
    if (!register) return;
    const handler: MainNavigatorHandler = (id, router, href) => {
      const parent = navigation.getParent?.();
      const shellState = parent?.getState();
      const activeShellRoute = shellState?.routes[shellState.index];
      const settingsIsOpen = activeShellRoute?.name === 'settings';

      if (id === 'settings') {
        if (!settingsIsOpen) router.push(href);
        else if (activeShellRoute.state?.key && (activeShellRoute.state.index ?? 0) > 0)
          parent?.dispatch({ ...StackActions.popToTop(), target: activeShellRoute.state.key });
        return true;
      }

      const state = resolveMainStackState(navigation);
      const plan = planMainNavigation(state, id);
      if (settingsIsOpen && shellState && parent) {
        if (plan.type === 'dispatch') {
          applyMainNavigationPlan(navigation, plan.actions);
          parent.dispatch({ ...StackActions.popToTop(), target: shellState.key });
        } else if (plan.type === 'noop') {
          parent.dispatch({ ...StackActions.popToTop(), target: shellState.key });
        } else {
          router.dismissTo(href);
        }
        return true;
      }

      switch (plan.type) {
        case 'fallback':
          return false;
        case 'noop':
          return true;
        case 'dispatch':
          applyMainNavigationPlan(navigation, plan.actions);
          return true;
      }
    };

    register(handler);
    return () => register(null);
  }, [navigation, register]);
}
