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

function popToStackRoot<TState extends NavigationState | PartialState<NavigationState>>(
  state: TState,
): TState {
  return { ...state, index: 0, routes: state.routes.slice(0, 1) };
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
      if (action.type !== 'POP_TO') {
        return original.getStateForAction(state, action, options);
      }

      if (action.target && action.target !== state.key) {
        return RouterActionHandling.Unhandled;
      }

      const payload = action.payload;
      const targetName = payload && 'name' in payload ? payload.name : undefined;
      if (typeof targetName !== 'string' || !state.routeNames.includes(targetName)) {
        return RouterActionHandling.Unhandled;
      }

      const previousRoute = state.routes[state.index];
      const result = original.getStateForAction(state, { ...action, type: 'NAVIGATE' }, options);
      if (!isActionHandled(result)) {
        return result;
      }

      // Keep the leaving tab's root mounted and drop its dismissed child screens.
      const nextRoutes =
        previousRoute && previousRoute.name !== targetName
          ? result.state.routes.map((route) => {
              const nested = route.state;
              if (
                route.key === previousRoute.key &&
                nested?.type === 'stack' &&
                typeof nested.index === 'number' &&
                nested.index > 0 &&
                Array.isArray(nested.routes) &&
                nested.routes.length > 0
              ) {
                return { ...route, state: popToStackRoot(nested) };
              }
              return route;
            })
          : result.state.routes;

      const focusedRoute = nextRoutes[result.state.index];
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
