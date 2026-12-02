import {
  isActionHandled,
  type NavigationAction,
  type NavigationState,
  type ParamListBase,
  type PartialState,
  type Router,
  RouterActionHandling,
  type StackNavigationState,
  type TabNavigationState,
} from 'expo-router/react-navigation';

type MainTabsState = TabNavigationState<ParamListBase>;
type MainTabsRouter = Router<MainTabsState, NavigationAction>;
type NestedState = NavigationState | PartialState<NavigationState>;
type ModuleStackState = NestedState & { crossTabReturnKey?: string };
type ModuleStackRouter = Router<StackNavigationState<ParamListBase>, NavigationAction>;

function seedInitialChatHistory(state: MainTabsState): MainTabsState {
  const chatRoute = state.routes[0];
  const focusedRoute = state.routes[state.index];
  if (state.history != null || chatRoute?.name !== '(chat)' || !focusedRoute) {
    return state;
  }
  const history: NonNullable<MainTabsState['history']> = [{ type: 'route', key: chatRoute.key }];
  if (focusedRoute.key !== chatRoute.key) history.push({ type: 'route', key: focusedRoute.key });
  return { ...state, history };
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

function stripCrossTabReturnKey<TState extends NestedState>(nested: TState): TState {
  const stack: ModuleStackState = nested;
  if ('crossTabReturnKey' in stack && stack.crossTabReturnKey !== undefined) {
    const { crossTabReturnKey: _ignored, ...clean } = stack;
    return clean as TState;
  }
  return nested;
}

function resetNestedStackToRoot<TState extends NestedState>(state: TState): TState {
  const nested = stripCrossTabReturnKey(state);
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

function restoreCrossTabEntryStack<TState extends NestedState>(nested: TState): TState {
  const { crossTabReturnKey } = nested as ModuleStackState;
  if (typeof crossTabReturnKey !== 'string') return nested;

  const clean = stripCrossTabReturnKey(nested);
  const entryIndex = clean.routes.findIndex((route) => route.key === crossTabReturnKey);
  if (entryIndex > 0) {
    return { ...clean, index: entryIndex - 1, routes: clean.routes.slice(0, entryIndex) };
  }
  return resetNestedStackToRoot(clean);
}

function collapseDuplicateIndexEntry<TState extends NestedState | undefined>(
  nested: TState,
): TState {
  if (!isStackLikeState(nested) || typeof nested.index !== 'number' || nested.index <= 0) {
    return nested;
  }

  const topRoute = nested.routes[nested.index];
  if (topRoute?.name !== 'index') return nested;

  const clean = stripCrossTabReturnKey(nested);
  const root = nested.routes[0];
  if (root?.name !== 'index') return { ...clean, index: 0, routes: [topRoute] };

  const reusedRoot = {
    ...root,
    ...('params' in topRoute ? { params: topRoute.params } : undefined),
    ...(topRoute.path !== undefined ? { path: topRoute.path } : undefined),
    ...(topRoute.state !== undefined ? { state: topRoute.state } : undefined),
  };
  return { ...clean, index: 0, routes: [reusedRoot] };
}

function getEnteredStack(nested: NestedState | undefined, isCrossTabPush: boolean) {
  const collapsed = collapseDuplicateIndexEntry(nested);
  if (collapsed !== nested) return collapsed;
  if (
    !isCrossTabPush ||
    !isStackLikeState(nested) ||
    typeof nested.index !== 'number' ||
    nested.index <= 0
  ) {
    return nested;
  }

  const topRoute = nested.routes[nested.index];
  if (topRoute?.name !== 'index' && typeof topRoute?.key === 'string') {
    const marked: ModuleStackState = { ...nested, crossTabReturnKey: topRoute.key };
    return marked;
  }
  return nested;
}

function dismissTabHistory(state: MainTabsState, nextState: MainTabsState): MainTabsState {
  const focusedRoute = nextState.routes[nextState.index];
  const previousRoute = state.routes[state.index];
  const history = state.history ?? [];
  const existingIndex = history.findLastIndex(
    (item) => item.type === 'route' && item.key === focusedRoute?.key,
  );
  const dismissedKeys = new Set<string>();
  if (previousRoute && previousRoute.name !== focusedRoute?.name) {
    dismissedKeys.add(previousRoute.key);
  }

  let nextHistory = nextState.history;
  let dismissedHistory: typeof history = [];
  if (existingIndex >= 0) {
    nextHistory = history.slice(0, existingIndex + 1);
    dismissedHistory = history.slice(existingIndex + 1);
  } else if (focusedRoute?.name === '(chat)') {
    nextHistory = [{ type: 'route', key: focusedRoute.key }];
    dismissedHistory = history;
  } else if (previousRoute && previousRoute.key !== focusedRoute?.key) {
    nextHistory = nextHistory?.filter((item) => item.key !== previousRoute.key);
  }
  for (const item of dismissedHistory) {
    if (item.type === 'route' && item.key !== focusedRoute?.key) dismissedKeys.add(item.key);
  }

  const routes =
    dismissedKeys.size === 0
      ? nextState.routes
      : nextState.routes.map((route) => {
          const nested = route.state;
          if (!dismissedKeys.has(route.key) || !isStackLikeState(nested)) return route;
          const reset = resetNestedStackToRoot(nested);
          return reset === nested ? route : { ...route, state: reset };
        });
  return { ...nextState, routes, history: nextHistory };
}

export function mainModuleStackRouterOverride(
  original: ModuleStackRouter,
): Pick<ModuleStackRouter, 'getStateForAction'> {
  return {
    getStateForAction(state, action, options) {
      const { crossTabReturnKey } = state as ModuleStackState;
      if (
        action.type === 'GO_BACK' &&
        (!action.target || action.target === state.key) &&
        typeof crossTabReturnKey === 'string' &&
        state.routes[state.index]?.key === crossTabReturnKey
      ) {
        // The tabs router owns the back step from a cross-tab entry.
        return RouterActionHandling.Unhandled;
      }

      const result = original.getStateForAction(state, action, options);
      if (!isActionHandled(result)) return result;

      const next = result.state;
      const returnKey = (next as ModuleStackState).crossTabReturnKey;
      if (
        typeof returnKey === 'string' &&
        !next.routes.slice(0, next.index + 1).some((route) => route.key === returnKey)
      ) {
        return { ...result, state: stripCrossTabReturnKey(next) };
      }
      return result;
    },
  };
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
      if (isPopTo) {
        return { ...result, state: dismissTabHistory(state, result.state) };
      }

      const focusedRoute = result.state.routes[result.state.index];
      const switchedTabs = previousRoute && focusedRoute && previousRoute.key !== focusedRoute.key;
      const isCrossTabPush = action.type === 'PUSH' && switchedTabs;
      // Keep earlier visits to this tab so Back can retrace the caller's path.
      const baseHistory =
        state.history && state.history.length > 0
          ? state.history
          : previousRoute
            ? [{ type: 'route' as const, key: previousRoute.key }]
            : [];
      const nextHistory = isCrossTabPush
        ? [...baseHistory, { type: 'route' as const, key: focusedRoute.key }]
        : result.state.history;
      let nextRoutes = result.state.routes;
      const nested = previousRoute?.state;
      if (switchedTabs && isStackLikeState(nested)) {
        let nextStack = nested;
        if (action.type === 'GO_BACK') {
          nextStack = restoreCrossTabEntryStack(nested);
          if (nextStack === nested && nested.routes[0]?.name !== 'index') {
            nextStack = resetNestedStackToRoot(nested);
          }
        } else if (action.type === 'REPLACE') {
          nextStack =
            nested.routes[0]?.name === 'index'
              ? stripCrossTabReturnKey(nested)
              : resetNestedStackToRoot(nested);
        }
        if (nextStack !== nested) {
          nextRoutes = nextRoutes.map((route) =>
            route.key === previousRoute.key ? { ...route, state: nextStack } : route,
          );
        }
      }

      if (
        (action.type === 'PUSH' || action.type === 'NAVIGATE' || action.type === 'REPLACE') &&
        payload &&
        'state' in payload &&
        payload.state != null &&
        focusedRoute
      ) {
        const enteredStack = getEnteredStack(focusedRoute.state, isCrossTabPush);
        if (enteredStack !== focusedRoute.state) {
          if (nextRoutes === result.state.routes) nextRoutes = nextRoutes.slice();
          nextRoutes[result.state.index] = { ...focusedRoute, state: enteredStack };
        }
      }

      return nextRoutes === result.state.routes && nextHistory === result.state.history
        ? result
        : { ...result, state: { ...result.state, routes: nextRoutes, history: nextHistory } };
    },
  };
}
