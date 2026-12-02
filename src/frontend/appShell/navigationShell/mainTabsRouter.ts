import {
  isActionHandled,
  type NavigationAction,
  type NavigationState,
  type ParamListBase,
  type PartialState,
  type Router,
  RouterActionHandling,
  type TabNavigationState,
} from 'expo-router/react-navigation';

type MainTabsState = TabNavigationState<ParamListBase>;
type MainTabsRouter = Router<MainTabsState, NavigationAction>;
type NestedState = NavigationState | PartialState<NavigationState>;

function seedInitialChatHistory(state: MainTabsState): MainTabsState {
  const chatRoute = state.routes[0];
  const focusedRoute = state.routes[state.index];
  if (state.history == null && state.index > 0 && chatRoute?.name === '(chat)' && focusedRoute) {
    return {
      ...state,
      history: [
        { type: 'route', key: chatRoute.key },
        { type: 'route', key: focusedRoute.key },
      ],
    };
  }
  return state;
}

function isStackLikeState(nested: NestedState | undefined): nested is NestedState {
  // Expo Router can attach a complete destination state before its stack router sets the type.
  return (
    nested != null &&
    (nested.type === undefined || nested.type === 'stack') &&
    Array.isArray(nested.routes) &&
    nested.routes.length > 0
  );
}

function mintStackRouteKey(state: NestedState, name: string) {
  const routeKeySeq =
    'routeKeySeq' in state && typeof state.routeKeySeq === 'number'
      ? state.routeKeySeq
      : state.routes.length;
  const stateKey = typeof state.key === 'string' ? state.key : '';
  const parentChain = stateKey.startsWith('navigator:')
    ? stateKey.slice('navigator:'.length)
    : stateKey || 'root';
  const chain = parentChain === 'root' ? String(routeKeySeq) : `${parentChain}-${routeKeySeq}`;
  return { key: `${name}:${chain}`, routeKeySeq: routeKeySeq + 1 };
}

function resetNestedStackToRoot<TState extends NestedState>(nested: TState): TState {
  if (nested.routes[0]?.name === 'index') {
    if (nested.index === 0 && nested.routes.length === 1) return nested;
    return { ...nested, index: 0, routes: nested.routes.slice(0, 1) };
  }

  const existingIndexRoute = nested.routes.find((route) => route.name === 'index');
  if (existingIndexRoute) {
    return { ...nested, index: 0, routes: [existingIndexRoute] };
  }

  if (Array.isArray(nested.routeNames) && nested.routeNames.includes('index')) {
    const { key, routeKeySeq } = mintStackRouteKey(nested, 'index');
    return { ...nested, index: 0, routeKeySeq, routes: [{ key, name: 'index' }] };
  }

  return nested;
}

function collapseDuplicateIndexEntry<TState extends NestedState | undefined>(
  nested: TState,
): TState {
  if (!isStackLikeState(nested) || typeof nested.index !== 'number' || nested.index <= 0) {
    return nested;
  }

  const topRoute = nested.routes[nested.index];
  if (topRoute?.name !== 'index') return nested;

  const root = nested.routes[0];
  if (root?.name !== 'index') return { ...nested, index: 0, routes: [topRoute] };

  const reusedRoot = {
    ...root,
    ...('params' in topRoute ? { params: topRoute.params } : undefined),
    ...(topRoute.path !== undefined ? { path: topRoute.path } : undefined),
    ...(topRoute.state !== undefined ? { state: topRoute.state } : undefined),
  };
  return { ...nested, index: 0, routes: [reusedRoot] };
}

export function mainTabsRouterOverride(
  original: MainTabsRouter,
): Pick<MainTabsRouter, 'getStateForDeclaredRoutes' | 'getStateForAction'> {
  return {
    getStateForDeclaredRoutes(state, routeNames) {
      return original.getStateForDeclaredRoutes(seedInitialChatHistory(state), routeNames);
    },
    getStateForAction(rawState, action, options) {
      const state = seedInitialChatHistory(rawState);
      const previousRoute = state.routes[state.index];
      const isPopTo = action.type === 'POP_TO';
      if (isPopTo && action.target && action.target !== state.key) {
        return RouterActionHandling.Unhandled;
      }

      const payload = action.payload;
      const targetName = isPopTo && payload && 'name' in payload ? payload.name : undefined;
      if (isPopTo && (typeof targetName !== 'string' || !state.routeNames.includes(targetName))) {
        return RouterActionHandling.Unhandled;
      }

      const result = original.getStateForAction(
        state,
        isPopTo ? { ...action, type: 'NAVIGATE' } : action,
        options,
      );
      if (!isActionHandled(result)) {
        return result;
      }

      const focusedRoute = result.state.routes[result.state.index];
      let nextRoutes = result.state.routes;
      const shouldResetPreviousTab =
        previousRoute &&
        (isPopTo
          ? previousRoute.name !== targetName
          : (action.type === 'GO_BACK' || action.type === 'REPLACE') &&
            focusedRoute &&
            previousRoute.key !== focusedRoute.key);
      const nested = previousRoute?.state;
      if (
        shouldResetPreviousTab &&
        isStackLikeState(nested) &&
        (isPopTo || nested.routes[0]?.name !== 'index')
      ) {
        const reset = resetNestedStackToRoot(nested);
        const leavingIndex = nextRoutes.findIndex((route) => route.key === previousRoute.key);
        const leavingRoute = nextRoutes[leavingIndex];
        if (reset !== nested && leavingRoute) {
          nextRoutes = nextRoutes.slice();
          nextRoutes[leavingIndex] = { ...leavingRoute, state: reset };
        }
      }

      if (!isPopTo) {
        if (
          (action.type === 'PUSH' || action.type === 'NAVIGATE' || action.type === 'REPLACE') &&
          payload &&
          'state' in payload &&
          payload.state != null &&
          focusedRoute
        ) {
          const collapsed = collapseDuplicateIndexEntry(focusedRoute.state);
          if (collapsed !== focusedRoute.state) {
            if (nextRoutes === result.state.routes) nextRoutes = nextRoutes.slice();
            nextRoutes[result.state.index] = { ...focusedRoute, state: collapsed };
          }
        }
        return nextRoutes === result.state.routes
          ? result
          : { ...result, state: { ...result.state, routes: nextRoutes } };
      }

      const history = state.history ?? [];
      const existingIndex = history.findLastIndex(
        (item) => item.type === 'route' && item.key === focusedRoute?.key,
      );
      let nextHistory = result.state.history;
      if (existingIndex >= 0) {
        nextHistory = history.slice(0, existingIndex + 1);
      } else if (focusedRoute?.name === '(chat)') {
        nextHistory = [{ type: 'route', key: focusedRoute.key }];
      } else if (previousRoute && previousRoute.key !== focusedRoute?.key) {
        nextHistory = nextHistory?.filter((item) => item.key !== previousRoute.key);
      }

      return { ...result, state: { ...result.state, routes: nextRoutes, history: nextHistory } };
    },
  };
}
